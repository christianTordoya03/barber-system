import { Component, inject, signal, computed, OnInit, OnDestroy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { TransactionCardComponent } from '../../../shared/ui/transaction-card/transaction-card';
import { ModalDetalleComponent } from '../../../shared/ui/modal-detalle/modal-detalle';
import { ModalCobroComponent } from '../../../shared/ui/modal-cobro/modal-cobro';
import { ModalConfirmComponent } from '../../../shared/ui/modal-confirm/modal-confirm';
import { TurnosService } from '../../../core/services/turnos';
import { ToastService } from '../../../core/services/toast';
import { StaffService } from '../../../core/services/staff';
import { CatalogoService } from '../../../core/services/catalogo';
import { OrdenAtencionComponent } from '../../../shared/ui/orden-atencion/orden-atencion';
import { SupabaseService } from '../../../core/supabase/supabase';
import { ClientesService } from '../../../core/services/clientes';

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [CommonModule, RouterModule, TransactionCardComponent, ModalDetalleComponent, ModalCobroComponent, ModalConfirmComponent, ReactiveFormsModule, OrdenAtencionComponent],
  templateUrl: './dashboard.html',
})
export class DashboardComponent implements OnInit, OnDestroy {
  private fb = inject(FormBuilder);
  private turnosService = inject(TurnosService);
  private toastService = inject(ToastService);
  private staffService = inject(StaffService);
  private catalogoService = inject(CatalogoService);
  private supabase = inject(SupabaseService);
  private clientesService = inject(ClientesService);

  now = signal(Date.now());
  intervalId: any;

  barberos = computed(() => this.staffService.empleados().filter(e => e.rol === 'barbero' && e.activo));
  servicios = this.catalogoService.servicios;
  esAdmin = signal<boolean>(false);

  hoyStr = signal<string>(this.formatDateToDDMMYYYY(new Date()));

  searchTerm = signal<string>('');
  searchBarbero = signal<string>('');
  currentPage = signal<number>(1);
  pageSize = 10;

  async ngOnInit() {
    this.intervalId = setInterval(() => {
      this.now.set(Date.now());
      const fechaActualReal = this.formatDateToDDMMYYYY(new Date());
      if (this.hoyStr() !== fechaActualReal) {
        this.hoyStr.set(fechaActualReal);
        this.staffService.cargarEmpleados();
      }
    }, 10000);

    const { data: { user } } = await this.supabase.client.auth.getUser();
    if (user) {
      const { data } = await this.supabase.client.from('empleados').select('rol').eq('email', user.email).maybeSingle();
      this.esAdmin.set(data?.rol?.toLowerCase() === 'admin');
    }
  }

  ngOnDestroy() {
    if (this.intervalId) clearInterval(this.intervalId);
  }

  getDuracionServicio(nombreServicio: string): number {
    const srv = this.servicios().find(s => s.nombre === nombreServicio);
    return srv?.duracion || 30;
  }

  calcularProgreso(turno: any): number {
    if (turno.estado !== 'in_progress' || !turno.horaInicio) return 0;
    const duracionMinutos = this.getDuracionServicio(turno.servicio);
    const inicioMs = new Date(turno.horaInicio).getTime();
    if (isNaN(inicioMs)) return 0; 

    const transcurridoMin = (this.now() - inicioMs) / 60000;
    let prog = (transcurridoMin / duracionMinutos) * 100;
    return Math.min(Math.max(prog, 0), 100);
  }

  getTiempoRestante(turno: any): string {
    if (turno.estado !== 'in_progress' || !turno.horaInicio) return '';
    const duracionMinutos = this.getDuracionServicio(turno.servicio);
    const inicioMs = new Date(turno.horaInicio).getTime();
    const transcurridoMin = (this.now() - inicioMs) / 60000;
    const restante = duracionMinutos - transcurridoMin;
    if (restante > 0) return `Faltan ~${Math.ceil(restante)} min`;
    return `Retrasado ~${Math.ceil(Math.abs(restante))} min`;
  }

  formatDateToDDMMYYYY(date: Date): string {
    const day = date.getDate().toString().padStart(2, '0');
    const month = (date.getMonth() + 1).toString().padStart(2, '0');
    const year = date.getFullYear();
    return `${day}/${month}/${year}`;
  }

  private readonly VIPS_50 = ['cesar', 'isaac', 'jefferson', 'jose', 'eduardo', 'axel'];

  private parseDateStr(fechaStr: string) {
    const match = fechaStr.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if (match) return { day: match[1].padStart(2, '0'), month: match[2].padStart(2, '0'), year: match[3] };
    return null;
  }

  private getValorFecha(fechaStr: string): number {
    const d = this.parseDateStr(fechaStr);
    if (!d) return 0;
    return parseInt(`${d.year}${d.month}${d.day}`);
  }

  private obtenerMinutosDesdeFecha(fechaStr: string): number {
    if (!fechaStr) return 0;
    const timePart = fechaStr.includes(',') ? fechaStr.split(',')[1].trim() : fechaStr.split(' ')[1]?.trim() || '';
    const match = timePart.match(/(\d{1,2}):(\d{2})/);
    if (!match) return 0;

    let hours = parseInt(match[1], 10);
    const minutes = parseInt(match[2], 10);

    if (timePart.toLowerCase().includes('p') && hours < 12) hours += 12;
    if (timePart.toLowerCase().includes('a') && hours === 12) hours = 0;

    return (hours * 60) + minutes;
  }

  private obtenerRangoSemanaActualVal(): { inicioVal: number; finVal: number } {
    const d = new Date();
    const dia = d.getDay() === 0 ? 7 : d.getDay(); // Domingo = 7

    const lunes = new Date(d);
    lunes.setDate(d.getDate() - dia + 1);

    const domingo = new Date(lunes);
    domingo.setDate(lunes.getDate() + 6);

    const aNumero = (fecha: Date) =>
      parseInt(
        `${fecha.getFullYear()}${(fecha.getMonth() + 1).toString().padStart(2, '0')}${fecha.getDate().toString().padStart(2, '0')}`,
        10
      );

    return { inicioVal: aNumero(lunes), finVal: aNumero(domingo) };
  }

  private totalSemanalPorBarbero = computed(() => {
    const { inicioVal, finVal } = this.obtenerRangoSemanaActualVal();
    const totales = new Map<string, number>();

    for (const t of this.turnosService.turnos()) {
      if (t.estado !== 'completed' && t.estado !== 'finished') continue;
      if (!t.fecha || !t.barbero) continue;

      const fechaVal = this.getValorFecha(t.fecha);
      if (fechaVal >= inicioVal && fechaVal <= finVal) {
        const key = t.barbero.trim().toLowerCase();
        totales.set(key, (totales.get(key) || 0) + (Number(t.monto) || 0));
      }
    }

    return totales;
  });

  private obtenerPorcentajeBarbero(nombreBarbero: string): number {
    const nombreMin = (nombreBarbero || '').trim().toLowerCase();

    // 1. Barberos VIP: siempre 50% (ignora lo que diga la columna comision en BD)
    if (this.VIPS_50.some(vip => nombreMin.includes(vip))) {
      return 50;
    }

    // 2. Resto de barberos: regla de meta semanal S/ 1,200
    const acumuladoSemana = this.totalSemanalPorBarbero().get(nombreMin) || 0;
    return acumuladoSemana >= 1200 ? 50 : 45;
  }

  formatearFechaCard(fechaStr: string): string {
    if (!fechaStr) return '';
    const d = this.parseDateStr(fechaStr);
    const timePart = fechaStr.includes(',') ? fechaStr.split(',')[1].trim() : fechaStr.split(' ')[1]?.trim() || '';
    const match = timePart.match(/(\d{1,2}):(\d{2})/);

    if (!d || !match) return fechaStr; 

    let hours = parseInt(match[1], 10);
    const minutes = match[2];

    if (timePart.toLowerCase().includes('p') && hours < 12) hours += 12;
    if (timePart.toLowerCase().includes('a') && hours === 12) hours = 0;

    const ampm = hours >= 12 ? 'PM' : 'AM';
    let h12 = hours % 12;
    h12 = h12 ? h12 : 12;

    return `${d.day}/${d.month}/${d.year} - ${h12}:${minutes} ${ampm}`;
  }

  ultimosMovimientos = computed(() => {
    const hoyVal = this.getValorFecha(this.hoyStr());
    const filtrados = this.turnosService.turnos().filter(t => {
      const turnoVal = this.getValorFecha(t.fecha);
      if (turnoVal > hoyVal) return false;
      if (turnoVal === hoyVal) return true;
      return (t.estado === 'pending' || t.estado === 'in_progress' || t.estado === 'finished');
    });

    return filtrados.sort((a, b) => {
      const getPriority = (estado: string) => {
        if (estado === 'finished') return 1;
        if (estado === 'in_progress') return 2;
        if (estado === 'pending') return 3;
        if (estado === 'completed') return 4;
        if (estado === 'annulled') return 5;
        return 5;
      };

      const pA = getPriority(a.estado);
      const pB = getPriority(b.estado);

      if (pA !== pB) return pA - pB;

      const valDiaA = this.getValorFecha(a.fecha);
      const valDiaB = this.getValorFecha(b.fecha);
      const minA = this.obtenerMinutosDesdeFecha(a.fecha);
      const minB = this.obtenerMinutosDesdeFecha(b.fecha);

      if (a.estado === 'completed' || a.estado === 'annulled') {
        if (valDiaA !== valDiaB) return valDiaB - valDiaA;
        if (minA !== minB) return minB - minA;
        return b.id - a.id;
      } else {
        if (valDiaA !== valDiaB) return valDiaA - valDiaB;
        if (minA !== minB) return minA - minB;
        return a.id - b.id; 
      }
    });
  });

  onSearchChange(event: Event) {
    const target = event.target as HTMLInputElement;
    this.searchTerm.set(target.value);
    this.currentPage.set(1);
  }

  onSearchBarbero(event: Event) {
    const target = event.target as HTMLSelectElement;
    this.searchBarbero.set(target.value);
    this.currentPage.set(1);
  }

  limpiarBusqueda() {
    this.searchTerm.set('');
    this.currentPage.set(1);
  }

  turnosFiltradosBusqueda = computed(() => {
    const term = this.searchTerm().toLowerCase();
    const barberoFiltro = this.searchBarbero();
    let lista = this.ultimosMovimientos();

    if (barberoFiltro) lista = lista.filter(t => t.barbero === barberoFiltro);
    if (term) lista = lista.filter(t => t.cliente?.toLowerCase().includes(term) || t.servicio?.toLowerCase().includes(term));
    return lista;
  });

  paginatedTurnos = computed(() => {
    const startIndex = (this.currentPage() - 1) * this.pageSize;
    return this.turnosFiltradosBusqueda().slice(startIndex, startIndex + this.pageSize);
  });

  totalPages = computed(() => Math.ceil(this.turnosFiltradosBusqueda().length / this.pageSize) || 1);

  nextPage() { if (this.currentPage() < this.totalPages()) this.currentPage.update(p => p + 1); }
  prevPage() { if (this.currentPage() > 1) this.currentPage.update(p => p - 1); }

  turnosParaMetricas = computed(() => {
    const barberoFiltro = this.searchBarbero();
    if (!barberoFiltro) return this.ultimosMovimientos();
    return this.ultimosMovimientos().filter(t => t.barbero === barberoFiltro);
  });

  dineroEnCaja = computed(() =>
    this.turnosParaMetricas()
      .filter(t => t.estado === 'completed')
      .reduce((total, turno) => total + (Number(turno.monto) || 0), 0)
  );

  cortesRealizados = computed(() =>
    this.turnosParaMetricas().filter(t => t.estado === 'completed').length
  );

  comisionesAPagar = computed(() => {
    const completados = this.turnosParaMetricas().filter(t => t.estado === 'completed');
    return completados.reduce((total, turno) => {
      const porcentaje = this.obtenerPorcentajeBarbero(turno.barbero);
      return total + ((Number(turno.monto) || 0) * (porcentaje / 100));
    }, 0);
  });

  isDetalleModalOpen = signal<boolean>(false);
  detalleSeleccionado = signal<any>(null);

  isModalCobroOpen = signal<boolean>(false);
  cobroSeleccionado = signal<any>(null);

  confirmConfig = signal({ isOpen: false, title: '', message: '', type: 'danger' as 'danger' | 'info', confirmText: '', action: () => { } });

  isEditModalOpen = signal<boolean>(false);
  editForm = this.fb.nonNullable.group({
    id: [0], cliente: ['', Validators.required], servicio: ['', Validators.required], barbero: ['', Validators.required], monto: [0, [Validators.required, Validators.min(0)]], metodoPago: ['Yape', Validators.required]
  });

  isEditPendienteModalOpen = signal<boolean>(false);
  editPendienteForm = this.fb.nonNullable.group({
    id: [0], cliente: ['', Validators.required], servicio: ['', Validators.required], barbero: ['', Validators.required], monto: [0, [Validators.required, Validators.min(0)]]
  });

  constructor() {
    this.editForm.get('servicio')?.valueChanges.subscribe(nombreServicio => {
      const servicioObj = this.servicios().find(s => s.nombre === nombreServicio);
      if (servicioObj) { this.editForm.patchValue({ monto: servicioObj.precio }, { emitEvent: false }); }
    });
    this.editPendienteForm.get('servicio')?.valueChanges.subscribe(nombreServicio => {
      const servicioObj = this.servicios().find(s => s.nombre === nombreServicio);
      if (servicioObj) { this.editPendienteForm.patchValue({ monto: servicioObj.precio }, { emitEvent: false }); }
    });
  }

  // --- MODO PESIMISTA: INICIAR TURNO MANUAL ---
  iniciarTurnoManual(id: number) {
    const turno = this.turnosService.turnos().find(t => t.id === id);
    if (!turno) return;

    const tieneEnCurso = this.turnosService.turnos().some(t =>
      t.barbero === turno.barbero &&
      t.estado === 'in_progress' &&
      t.id !== id
    );

    const ejecutarInicio = async () => {
      try {
        // 1. ESPERAMOS RESPUESTA DE SUPABASE
        await this.turnosService.actualizarTurno(id, {
          estado: 'in_progress',
          horaInicio: new Date().toISOString()
        });

        const barberoObj = this.staffService.empleados().find(e => e.nombre === turno.barbero);
        if (barberoObj) {
          await this.staffService.actualizarEmpleado(barberoObj.id, { estado_asistencia: 'ocupado' });
        }

        this.toastService.show(`Servicio de ${turno.barbero} iniciado.`, 'success');
      } catch (error) {
        this.toastService.show('Error de conexión al iniciar el turno.', 'error');
      } finally {
        this.cerrarConfirmacion();
      }
    };

    if (tieneEnCurso) {
      this.confirmConfig.set({
        isOpen: true,
        title: 'Barbero Ocupado',
        message: `El barbero ${turno.barbero} ya tiene un servicio en curso. ¿Estás seguro de iniciar otro al mismo tiempo?`,
        type: 'info',
        confirmText: 'Sí, Iniciar de todos modos',
        action: ejecutarInicio
      });
    } else {
      ejecutarInicio();
    }
  }

  abrirModalCobro(id: number) {
    const cobro = this.ultimosMovimientos().find(c => c.id === id);
    if (cobro) { this.cobroSeleccionado.set(cobro); this.isModalCobroOpen.set(true); }
  }

  cerrarModalCobro() {
    this.isModalCobroOpen.set(false);
    setTimeout(() => this.cobroSeleccionado.set(null), 300);
  }

  // --- MODO PESIMISTA: COBRAR TICKET ---
  async confirmarCobro(metodo: string) {
    const id = this.cobroSeleccionado()?.id;
    if (!id) return;
    
    const turno = this.ultimosMovimientos().find(t => t.id === id);
    const montoFinal = metodo === 'Canje' ? 0 : (turno?.monto || 0);

    try {
      // 1. ACTUALIZAR TURNO ESPERANDO RESPUESTA DE LA BASE DE DATOS (Con límite de 8 seg)
      await this.turnosService.actualizarTurno(id, { 
        estado: 'completed', 
        fecha: new Date().toLocaleString('es-PE'), 
        metodoPago: metodo,
        monto: montoFinal 
      });

      // // 2. FIDELIZACIÓN (Ya es asíncrono - SUSPENDIDO TEMPORALMENTE)
      // if (turno && turno.cliente && turno.cliente.trim() !== 'Cliente EL SERBIO') {
      //   try {
      //     const { data: clienteDB } = await this.supabase.client
      //       .from('clientes')
      //       .select('*')
      //       .eq('nombre', turno.cliente.trim())
      //       .maybeSingle();

      //     if (clienteDB) {
      //       const puntosActuales = clienteDB.puntos_acumulados || 0;
      //       const visitasActuales = clienteDB.visitas_totales || 0;
            
      //       let nuevosPuntos = puntosActuales;
      //       let mensajeToast = '';

      //       if (metodo === 'Canje') {
      //         nuevosPuntos = 0;
      //         mensajeToast = `¡🎁 Corte gratis canjeado para ${clienteDB.nombre}! Tarjeta reiniciada.`;
      //       } else {
      //         nuevosPuntos = puntosActuales + 1;
      //         if (nuevosPuntos >= 5) {
      //            mensajeToast = `¡Atención! ${clienteDB.nombre} llegó a 5 sellos. Su próximo corte es GRATIS 🎁.`;
      //         } else {
      //            mensajeToast = `Genial, ${clienteDB.nombre} ahora tiene ${nuevosPuntos} sello(s).`;
      //         }
      //       }

      //       await this.supabase.client.from('clientes')
      //         .update({
      //           visitas_totales: visitasActuales + 1,
      //           puntos_acumulados: nuevosPuntos,
      //           ultima_visita: new Date().toISOString()
      //         })
      //         .eq('id', clienteDB.id);

      //       setTimeout(() => this.toastService.show(mensajeToast, 'success'), 500);
            
      //       if (this.clientesService.cargarClientes) {
      //         this.clientesService.cargarClientes();
      //       }
      //     }
      //   } catch (error) {
      //     console.error('Error al actualizar fidelización:', error);
      //   }
      // }

      // 3. LIBERAR BARBERO
      if (turno && turno.barbero) {
        const barberoObj = this.staffService.empleados().find(e => e.nombre === turno.barbero);
        if (barberoObj) {
          await this.staffService.actualizarEmpleado(barberoObj.id, {
            estado_asistencia: 'disponible',
            ultima_vez_disponible: new Date().toISOString()
          });
        }
      }

      // Si llegó hasta aquí, todo fue un éxito
      this.toastService.show(`Turno cobrado con ${metodo}`, 'success');

    } catch (error: any) {
      console.error('Fallo capturado al cobrar:', error);
      
      // ALERTA INTELIGENTE DE MICRO CORTE
      if (error?.message === 'OFFLINE' || error?.message === 'TIMEOUT') {
        this.toastService.show('Micro corte de internet. Por favor, presiona F5 para recargar el sistema.', 'error');
      } else {
        this.toastService.show('Error de red. El cobro no se guardó.', 'error');
      }

    } finally {
      // Cerramos siempre al final para desbloquear la pantalla y destruir el botón de "Procesando..."
      this.cerrarModalCobro(); 
    }
  }

  verDetalle(id: number) {
    const mov = this.ultimosMovimientos().find(m => m.id === id);
    if (mov) { this.detalleSeleccionado.set(mov); this.isDetalleModalOpen.set(true); }
  }

  cerrarDetalle() { this.isDetalleModalOpen.set(false); }

  abrirModalEditar(id: number) {
    const mov = this.ultimosMovimientos().find(m => m.id === id);
    const turno = this.turnosService.turnos().find(t => t.id === id);
    
    if (turno && turno.estado === 'completed' && !this.esAdmin()) {
      this.toastService.show('Seguridad: Acción denegada. El ticket ya fue cobrado y está cerrado.', 'error');
      return;
    }
    
    if (mov) {
      if (mov.estado === 'pending' || mov.estado === 'in_progress' || mov.estado === 'finished') {
        this.editPendienteForm.patchValue({ id: mov.id, cliente: mov.cliente, servicio: mov.servicio, barbero: mov.barbero, monto: mov.monto }, { emitEvent: false });
        this.isEditPendienteModalOpen.set(true);
      } else {
        this.editForm.patchValue({ id: mov.id, cliente: mov.cliente, servicio: mov.servicio, barbero: mov.barbero, monto: mov.monto, metodoPago: mov.metodoPago || 'Efectivo' }, { emitEvent: false });
        this.isEditModalOpen.set(true);
      }
    }
  }

  // --- MODO PESIMISTA: GUARDAR EDICIÓN ---
  async guardarEdicion() {
    if (this.editForm.invalid) return;
    const val = this.editForm.getRawValue();
    try {
      await this.turnosService.actualizarTurno(val.id, { cliente: val.cliente, servicio: val.servicio, barbero: val.barbero, monto: val.monto, metodoPago: val.metodoPago });
      this.toastService.show('Cobro editado correctamente', 'success');
      this.isEditModalOpen.set(false);
    } catch(error) {
      this.toastService.show('Error al guardar edición. Verifica tu internet.', 'error');
    }
  }

  async guardarEdicionPendiente() {
    if (this.editPendienteForm.invalid) return;
    const val = this.editPendienteForm.getRawValue();
    try {
      await this.turnosService.actualizarTurno(val.id, { cliente: val.cliente, servicio: val.servicio, barbero: val.barbero, monto: val.monto });
      this.toastService.show('Turno actualizado correctamente', 'success');
      this.isEditPendienteModalOpen.set(false);
    } catch(error) {
      this.toastService.show('Error al guardar actualización. Verifica tu internet.', 'error');
    }
  }

  // --- MODO PESIMISTA: ANULAR COBRO ---
  anularCobro(id: number) {
    const turno = this.turnosService.turnos().find(t => t.id === id);

    if (turno && (turno.estado === 'in_progress' || turno.estado === 'finished' || turno.estado === 'completed') && !this.esAdmin()) {
      this.toastService.show('Seguridad: Acción denegada. Solo el Administrador puede anular operaciones iniciadas o cobradas.', 'error');
      return;
    }

    const esPendiente = turno?.estado === 'pending' || turno?.estado === 'in_progress';

    this.confirmConfig.set({
      isOpen: true,
      title: esPendiente ? 'Cancelar Turno' : 'Anular Cobro',
      message: esPendiente ? '¿Es seguro de cancelar este servicio?' : '¿Es seguro de anular este ingreso de caja?',
      type: 'danger',
      confirmText: esPendiente ? 'Sí, Cancelar' : 'Sí, Anular',
      action: async () => {
        try {
          await this.turnosService.actualizarTurno(id, { estado: 'annulled' });

          if (turno && turno.barbero && (turno.estado === 'in_progress' || turno.estado === 'finished')) {
            const barberoObj = this.staffService.empleados().find(e => e.nombre === turno.barbero);
            if (barberoObj) {
              await this.staffService.actualizarEmpleado(barberoObj.id, {
                estado_asistencia: 'disponible',
                ultima_vez_disponible: new Date().toISOString()
              });
            }
          }

          this.toastService.show('Acción completada correctamente', 'success');
        } catch (error) {
          this.toastService.show('Error al anular. Verifica tu conexión.', 'error');
        } finally {
          this.cerrarConfirmacion();
        }
      }
    });
  }

  // --- MODO PESIMISTA: RESTAURAR COBRO ---
  restaurarCobro(id: number) {
    if (!this.esAdmin()) {
      this.toastService.show('Seguridad: Solo el administrador puede restaurar registros anulados.', 'error');
      return;
    }
    this.confirmConfig.set({
      isOpen: true, 
      title: 'Restaurar Cobro', 
      message: '¿Deseas deshacer la anulación y devolver el registro a la caja?', 
      type: 'info', 
      confirmText: 'Sí, Restaurar',
      action: async () => {
        try {
          await this.turnosService.actualizarTurno(id, { estado: 'completed' });
          this.toastService.show('Cobro restaurado exitosamente', 'success');
        } catch (error) {
          this.toastService.show('Error al restaurar. Verifica tu conexión.', 'error');
        } finally {
          this.cerrarConfirmacion();
        }
      }
    });
  }

  cerrarConfirmacion() { this.confirmConfig.update(c => ({ ...c, isOpen: false })); }
}