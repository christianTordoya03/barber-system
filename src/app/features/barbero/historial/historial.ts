import { Component, inject, signal, computed, effect, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { TurnosService } from '../../../core/services/turnos';
import { StaffService } from '../../../core/services/staff';
import { GastosService } from '../../../core/services/gastos';
import { ComisionesService } from '../../../core/services/comisiones';
import { SupabaseService } from '../../../core/supabase/supabase';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';

@Component({
  selector: 'app-barbero-historial',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './historial.html',
})
export class BarberoHistorialComponent implements OnInit {
  private turnosService = inject(TurnosService);
  private staffService = inject(StaffService);
  private gastosService = inject(GastosService);
  private comisionesService = inject(ComisionesService);
  private supabase = inject(SupabaseService);

  nombreCompleto = signal<string>('');
  empleadoId = signal<number | null>(null);
  private comisionFallback = signal<number | null>(null);

  hoyStrHtml = (() => {
    const d = new Date();
    return `${d.getFullYear()}-${(d.getMonth() + 1).toString().padStart(2, '0')}-${d.getDate().toString().padStart(2, '0')}`;
  })();

  fechaInicio = signal<string>(this.hoyStrHtml);
  fechaFin = signal<string>(this.hoyStrHtml);

  filtroAplicado = signal({ inicio: this.hoyStrHtml, fin: this.hoyStrHtml });
  hasSearched = signal<boolean>(false);

  private mismoBarbero(a?: string, b?: string): boolean {
    return (a || '').trim().toLowerCase() === (b || '').trim().toLowerCase();
  }

  constructor() {
    effect(() => {
      const email = this.supabase.session()?.user?.email?.trim().toLowerCase();
      const lista = this.staffService.empleados();
      if (email && lista.length > 0) {
        const emp = lista.find(e => (e.email || '').trim().toLowerCase() === email);
        if (emp?.id !== undefined) {
          this.nombreCompleto.set(emp.nombre);
          this.empleadoId.set(emp.id);
        }
      }
    });

    effect(() => {
      if (this.supabase.syncTick() > 0 && this.empleadoId() === null) {
        this.cargarBarberoActual();
      }
    });
  }

  async ngOnInit() {
    await this.cargarBarberoActual();
    this.setSemanaActual();
  }

  private async cargarBarberoActual() {
    try {
      const {
        data: { session },
      } = await this.supabase.client.auth.getSession();
      const email = session?.user?.email?.trim().toLowerCase();
      if (!email) return;

      const empLocal = this.staffService
        .empleados()
        .find(e => (e.email || '').trim().toLowerCase() === email);

      if (empLocal?.id !== undefined) {
        this.nombreCompleto.set(empLocal.nombre);
        this.empleadoId.set(empLocal.id);
        return;
      }

      const { data: emp } = await this.supabase.client
        .from('empleados')
        .select('id, nombre, comision')
        .ilike('email', email)
        .maybeSingle();

      if (emp?.id !== undefined) {
        this.nombreCompleto.set(emp.nombre);
        this.empleadoId.set(emp.id);
        if (emp.comision !== undefined && emp.comision !== null) {
          this.comisionFallback.set(Number(emp.comision));
        }
        this.comisionesService.cargarTodas();
      }
    } catch (e) {
      console.error('Error cargando perfil en historial:', e);
    }
  }

  // =========================================
  // LÓGICA DE FECHAS SEMANALES
  // =========================================
  private obtenerRangoSemana(fechaRef: Date) {
    const d = new Date(fechaRef);
    const dia = d.getDay() === 0 ? 7 : d.getDay();

    const lunes = new Date(d);
    lunes.setDate(d.getDate() - dia + 1);

    const domingo = new Date(lunes);
    domingo.setDate(lunes.getDate() + 6);

    const formatear = (fecha: Date) =>
      `${fecha.getFullYear()}-${(fecha.getMonth() + 1).toString().padStart(2, '0')}-${fecha.getDate().toString().padStart(2, '0')}`;

    return { inicio: formatear(lunes), fin: formatear(domingo) };
  }

  setSemanaActual() {
    const { inicio, fin } = this.obtenerRangoSemana(new Date());
    this.fechaInicio.set(inicio);
    this.fechaFin.set(fin);
    this.buscar();
  }

  setSemanaPasada() {
    const fechaPasada = new Date();
    fechaPasada.setDate(fechaPasada.getDate() - 7);
    const { inicio, fin } = this.obtenerRangoSemana(fechaPasada);
    this.fechaInicio.set(inicio);
    this.fechaFin.set(fin);
    this.buscar();
  }

  // =========================================
  // LÓGICA DE FILTROS
  // =========================================
  private parseDateStr(fechaStr: string) {
    if (!fechaStr) return null;
    const match = fechaStr.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if (match) {
      return {
        day: match[1].padStart(2, '0'),
        month: match[2].padStart(2, '0'),
        year: match[3],
      };
    }
    const matchISO = fechaStr.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (matchISO) {
      return {
        day: matchISO[3].padStart(2, '0'),
        month: matchISO[2].padStart(2, '0'),
        year: matchISO[1],
      };
    }
    return null;
  }

  private getValorFecha(fechaStr: string): number {
    const d = this.parseDateStr(fechaStr);
    if (!d) return 0;
    return parseInt(`${d.year}${d.month}${d.day}`, 10);
  }

  private obtenerMinutosDesdeFecha(fechaStr: string): number {
    if (!fechaStr) return 0;
    const timePart = fechaStr.includes(',')
      ? fechaStr.split(',')[1].trim()
      : fechaStr.split(' ')[1]?.trim() || '';
    const match = timePart.match(/(\d{1,2}):(\d{2})/);
    if (!match) return 0;

    let hours = parseInt(match[1], 10);
    const minutes = parseInt(match[2], 10);
    if (timePart.toLowerCase().includes('p') && hours < 12) hours += 12;
    if (timePart.toLowerCase().includes('a') && hours === 12) hours = 0;
    return hours * 60 + minutes;
  }

  turnosFiltrados = computed(() => {
    if (!this.hasSearched() || !this.nombreCompleto()) return [];
    const filtro = this.filtroAplicado();
    const inicioStr = filtro.inicio.replace(/-/g, '');
    const finStr = filtro.fin.replace(/-/g, '');

    return this.turnosService
      .turnos()
      .filter(t => {
        if (
          !this.mismoBarbero(t.barbero, this.nombreCompleto()) ||
          (t.estado !== 'completed' && t.estado !== 'finished')
        ) {
          return false;
        }
        const d = this.parseDateStr(t.fecha);
        if (d) {
          const itemStr = `${d.year}${d.month}${d.day}`;
          return itemStr >= inicioStr && itemStr <= finStr;
        }
        return false;
      })
      .sort((a, b) => {
        const valA = this.getValorFecha(a.fecha);
        const valB = this.getValorFecha(b.fecha);
        if (valA !== valB) return valB - valA;

        const minA = this.obtenerMinutosDesdeFecha(a.fecha);
        const minB = this.obtenerMinutosDesdeFecha(b.fecha);
        if (minA !== minB) return minB - minA;

        return b.id - a.id;
      });
  });

  comisionesFiltradas = computed(() => {
    if (!this.hasSearched()) return [];
    const id = this.empleadoId();
    if (!id) return [];

    const filtro = this.filtroAplicado();
    const inicioStr = filtro.inicio.replace(/-/g, '');
    const finStr = filtro.fin.replace(/-/g, '');

    return this.comisionesService.comisiones().filter(c => {
      if (Number(c.empleado_id) !== Number(id) || c.estado === 'anulado') return false;
      const d = this.parseDateStr(c.fecha);
      if (d) {
        const itemStr = `${d.year}${d.month}${d.day}`;
        return itemStr >= inicioStr && itemStr <= finStr;
      }
      return false;
    });
  });

  adelantosFiltrados = computed(() => {
    if (!this.hasSearched()) return [];
    const id = this.empleadoId();
    if (!id) return [];

    const filtro = this.filtroAplicado();
    const inicioStr = filtro.inicio.replace(/-/g, '');
    const finStr = filtro.fin.replace(/-/g, '');

    return this.gastosService.gastos().filter(g => {
      if (Number(g.empleado_id) !== Number(id) || g.estado === 'anulado') return false;
      const d = this.parseDateStr(g.fecha);
      if (d) {
        const itemStr = `${d.year}${d.month}${d.day}`;
        return itemStr >= inicioStr && itemStr <= finStr;
      }
      return false;
    });
  });

  // =========================================
  // METAS Y COMISIÓN (dinámica desde Equipo de Trabajo)
  // =========================================
  totalProducido = computed(() =>
    this.turnosFiltrados().reduce((acc, t) => acc + Number(t.monto), 0)
  );

  private empleadoActual = computed(() => {
    const id = this.empleadoId();
    if (id !== null) {
      const porId = this.staffService.empleados().find(e => Number(e.id) === Number(id));
      if (porId) return porId;
    }
    const nombre = this.nombreCompleto();
    if (nombre) {
      return this.staffService.empleados().find(e => this.mismoBarbero(e.nombre, nombre)) || null;
    }
    return null;
  });

  private reglaComision = computed(() => {
    const emp = this.empleadoActual();
    const referencia =
      emp ?? (this.comisionFallback() !== null ? { comision: this.comisionFallback()! } : null);
    return this.staffService.calcularReglaComision(referencia, this.totalProducido());
  });

  esExcepcionVIP = computed(() => this.reglaComision().esFijo50);

  comisionPorcentaje = computed(() => this.reglaComision().porcentaje);

  faltaParaMeta = computed(() => this.reglaComision().faltaParaMeta);

  comisionNeta = computed(() => (this.totalProducido() * this.comisionPorcentaje()) / 100);

  totalComisionesExtras = computed(() =>
    this.comisionesFiltradas().reduce((acc, c) => acc + Number(c.monto), 0)
  );
  totalAdelantos = computed(() =>
    this.adelantosFiltrados().reduce((acc, g) => acc + Number(g.monto), 0)
  );

  pagoFinal = computed(
    () => this.comisionNeta() + this.totalComisionesExtras() - this.totalAdelantos()
  );

  buscar() {
    this.filtroAplicado.set({ inicio: this.fechaInicio(), fin: this.fechaFin() });
    this.hasSearched.set(true);
  }

  generarPDF() {
    const doc = new jsPDF();
    doc.setProperties({
      title: 'Reporte de Ganancias y Adelantos',
      subject: 'EL SERBIO Barber Shop',
      author: 'EL SERBIO',
    });
    const filtro = this.filtroAplicado();
    const [y1, m1, d1] = filtro.inicio.split('-');
    const [y2, m2, d2] = filtro.fin.split('-');
    const subtitulo = `Barbero: ${this.nombreCompleto()} | Del ${d1}/${m1}/${y1} al ${d2}/${m2}/${y2}`;

    doc.setFontSize(16);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(89, 93, 100);
    doc.text('REPORTE DE GANANCIAS Y ADELANTOS', 105, 20, { align: 'center' });
    doc.setLineWidth(0.5);
    doc.setDrawColor(150, 150, 150);
    doc.line(14, 26, 196, 26);
    doc.setFontSize(11);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(50, 50, 50);
    doc.text(subtitulo, 14, 38);

    const bodyData: any[] = [];

    if (this.turnosFiltrados().length > 0) {
      this.turnosFiltrados().forEach(t =>
        bodyData.push([`${t.fecha.split(',')[0]} - ${t.servicio}`, `S/ ${Number(t.monto).toFixed(2)}`])
      );
      bodyData.push([
        { content: 'Total Generado por Cortes:', styles: { fontStyle: 'bold', fillColor: [240, 240, 240] } },
        { content: `S/ ${this.totalProducido().toFixed(2)}`, styles: { fontStyle: 'bold', fillColor: [240, 240, 240] } },
      ]);
      bodyData.push([
        { content: `Tu Comisión Base (${this.comisionPorcentaje()}%):`, styles: { fontStyle: 'bold', fillColor: [254, 243, 199] } },
        { content: `S/ ${this.comisionNeta().toFixed(2)}`, styles: { fontStyle: 'bold', fillColor: [254, 243, 199] } },
      ]);
    }

    if (this.comisionesFiltradas().length > 0) {
      bodyData.push([
        {
          content: '--- PROPINAS Y COMISIONES EXTRAS ---',
          colSpan: 2,
          styles: { halign: 'center', fillColor: [209, 250, 229], textColor: [6, 95, 70], fontStyle: 'bold' },
        },
      ]);
      this.comisionesFiltradas().forEach(c => {
        const desc = c.descripcion ? `(${c.descripcion})` : '';
        bodyData.push([`${c.fecha} - [${c.tipo.toUpperCase()}] ${desc}`, `+ S/ ${Number(c.monto).toFixed(2)}`]);
      });
      bodyData.push([
        { content: 'Total Propinas / Extras Ganadas:', styles: { fontStyle: 'bold', textColor: [6, 95, 70] } },
        { content: `+ S/ ${this.totalComisionesExtras().toFixed(2)}`, styles: { fontStyle: 'bold', textColor: [6, 95, 70] } },
      ]);
    }

    if (this.adelantosFiltrados().length > 0) {
      bodyData.push([
        {
          content: '--- ADELANTOS / DESCUENTOS ---',
          colSpan: 2,
          styles: { halign: 'center', fillColor: [254, 226, 226], textColor: [220, 38, 38], fontStyle: 'bold' },
        },
      ]);
      this.adelantosFiltrados().forEach(g =>
        bodyData.push([`${g.fecha.split(',')[0]} - ${g.descripcion}`, `- S/ ${Number(g.monto).toFixed(2)}`])
      );
      bodyData.push([
        { content: 'Total Adelantos Restados:', styles: { fontStyle: 'bold', textColor: [220, 38, 38] } },
        { content: `- S/ ${this.totalAdelantos().toFixed(2)}`, styles: { fontStyle: 'bold', textColor: [220, 38, 38] } },
      ]);
    }

    bodyData.push([
      { content: 'TOTAL NETO A RECIBIR:', styles: { fontStyle: 'bold', fillColor: [219, 234, 254], textColor: [30, 64, 175] } },
      { content: `S/ ${this.pagoFinal().toFixed(2)}`, styles: { fontStyle: 'bold', fillColor: [219, 234, 254], textColor: [30, 64, 175] } },
    ]);

    autoTable(doc, {
      startY: 45,
      head: [['Detalle', 'Monto']],
      body: bodyData,
      theme: 'grid',
      headStyles: { fillColor: [89, 93, 100], textColor: 255, fontStyle: 'bold' },
      columnStyles: { 1: { halign: 'right' } },
    });

    const blob = doc.output('blob');
    window.open(URL.createObjectURL(blob), '_blank');
  }
}