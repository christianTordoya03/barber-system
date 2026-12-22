import { Component, inject, signal, computed, OnInit, OnDestroy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, FormsModule, Validators } from '@angular/forms';
import { TurnosService } from '../../../core/services/turnos';
import { StaffService } from '../../../core/services/staff';
import { CatalogoService } from '../../../core/services/catalogo';
import { ToastService } from '../../../core/services/toast';
import { ModalDetalleComponent } from '../../../shared/ui/modal-detalle/modal-detalle';
import { ModalConfirmComponent } from '../../../shared/ui/modal-confirm/modal-confirm';
import { Turno, Empleado } from '../../../core/models/marina';
import { RouterModule } from '@angular/router';
import { WhatsappService } from '../../../core/services/whatsapp';

@Component({
  selector: 'app-admin-agenda',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    FormsModule,
    ModalDetalleComponent,
    ModalConfirmComponent,
    RouterModule,
  ],
  templateUrl: './agenda.html',
})
export class AgendaComponent implements OnInit, OnDestroy {
  private fb = inject(FormBuilder);
  private turnosService = inject(TurnosService);
  private staffService = inject(StaffService);
  private catalogoService = inject(CatalogoService);
  private toastService = inject(ToastService);
  private whatsappService = inject(WhatsappService);

  barberos = computed(() =>
    this.staffService.empleados().filter(e => e.rol === 'barbero' && e.activo)
  );
  servicios = this.catalogoService.servicios;
  solicitudesWeb = computed(() =>
    this.turnosService.turnos().filter(t => t.estado === 'pending_confirmation')
  );

  private procesandoAccion = false;

  obtenerFechaActual() {
    const d = new Date();
    const y = d.getFullYear();
    const m = (d.getMonth() + 1).toString().padStart(2, '0');
    const day = d.getDate().toString().padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  hoyStrHtml = signal<string>(this.obtenerFechaActual());

  fechaInicio = signal<string>(this.hoyStrHtml());
  fechaFin = signal<string>(this.hoyStrHtml());
  searchTermBarbero = signal<string>('');

  filtroAplicado = signal({
    inicio: this.hoyStrHtml(),
    fin: this.hoyStrHtml(),
  });

  intervalId: any;

  private mismoBarbero(a?: string, b?: string): boolean {
    return (a || '').trim().toLowerCase() === (b || '').trim().toLowerCase();
  }

  private tieneOtroCorteEnCurso(nombreBarbero: string, excluirTurnoId: number): boolean {
    return this.turnosService
      .turnos()
      .some(
        t =>
          t.id !== excluirTurnoId &&
          this.mismoBarbero(t.barbero, nombreBarbero) &&
          t.estado === 'in_progress'
      );
  }

  ngOnInit() {
    this.buscar();

    this.intervalId = setInterval(() => {
      const nuevoHoy = this.obtenerFechaActual();
      if (this.hoyStrHtml() !== nuevoHoy) {
        const estabaViendoHoy =
          this.fechaInicio() === this.hoyStrHtml() && this.fechaFin() === this.hoyStrHtml();
        this.hoyStrHtml.set(nuevoHoy);

        if (estabaViendoHoy) {
          this.verHoy();
        }
      }
    }, 10000);
  }

  ngOnDestroy() {
    if (this.intervalId) clearInterval(this.intervalId);
  }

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

  extraerHora(fechaCompleta: string): string {
    if (!fechaCompleta || !fechaCompleta.includes(',')) return '--:--';
    const timePart = fechaCompleta.split(',')[1].trim();
    const match = timePart.match(/(\d{1,2}):(\d{2})/);
    if (!match) return '--:--';
    let hours = parseInt(match[1], 10);
    const minutes = match[2];
    if (timePart.toLowerCase().includes('p') && hours < 12) hours += 12;
    if (timePart.toLowerCase().includes('a') && hours === 12) hours = 0;
    const ampm = hours >= 12 ? 'PM' : 'AM';
    let h12 = hours % 12;
    h12 = h12 ? h12 : 12;
    return `${h12}:${minutes} ${ampm}`;
  }

  extraerFechaCorta(fechaCompleta: string): string {
    if (!fechaCompleta || !fechaCompleta.includes(',')) return '';
    const datePart = fechaCompleta.split(',')[0].trim();
    const partes = datePart.split('/');
    if (partes.length >= 2) return `${partes[0]}/${partes[1]}`;
    return '';
  }

  onSearchBarbero(event: Event) {
    const target = event.target as HTMLSelectElement;
    this.searchTermBarbero.set(target.value);
  }

  buscar() {
    this.filtroAplicado.set({ inicio: this.fechaInicio(), fin: this.fechaFin() });
  }

  verHoy() {
    this.fechaInicio.set(this.hoyStrHtml());
    this.fechaFin.set(this.hoyStrHtml());
    this.searchTermBarbero.set('');
    this.buscar();
  }

  barberosConAgenda = computed(() => {
    const inicioStr = this.filtroAplicado().inicio.replace(/-/g, '');
    const finStr = this.filtroAplicado().fin.replace(/-/g, '');
    const filtroBarbero = this.searchTermBarbero();

    let listaBarberos = this.barberos();
    if (filtroBarbero) {
      listaBarberos = listaBarberos.filter(b => this.mismoBarbero(b.nombre, filtroBarbero));
    }

    const resultado: { barbero: Empleado; turnos: Turno[] }[] = [];

    for (const barbero of listaBarberos) {
      const turnosDelBarbero = this.turnosService
        .turnos()
        .filter(t => {
          if (!this.mismoBarbero(t.barbero, barbero.nombre) || t.estado === 'annulled') {
            return false;
          }
          const d = this.parseDateStr(t.fecha);
          if (!d) return false;
          const itemStr = `${d.year}${d.month}${d.day}`;
          return itemStr >= inicioStr && itemStr <= finStr;
        })
        .sort((a, b) => {
          const valA = this.getValorFecha(a.fecha);
          const valB = this.getValorFecha(b.fecha);
          if (valA !== valB) return valA - valB;

          const minA = this.obtenerMinutosDesdeFecha(a.fecha);
          const minB = this.obtenerMinutosDesdeFecha(b.fecha);
          if (minA !== minB) return minA - minB;

          return a.id - b.id;
        });

      if (turnosDelBarbero.length > 0) {
        resultado.push({ barbero, turnos: turnosDelBarbero });
      }
    }
    return resultado;
  });

  async confirmarSolicitudWeb(turno: Turno) {
    if (this.procesandoAccion) return;
    this.procesandoAccion = true;

    try {
      await this.turnosService.actualizarTurno(turno.id, { estado: 'pending' });

      const match = turno.notas?.match(/\(Telf:\s*([0-9+]+)\)/);
      const telefono = match ? match[1] : '';

      const plantilla =
        this.whatsappService.obtenerPlantilla('confirmacion') ||
        'Hola {nombre} ✂️ Tu cita en EL SERBIO para tu {servicio} el {fecha} a las {hora} con {barbero} ha sido confirmada. ¡Te esperamos!';

      const mensaje = this.whatsappService.generarMensaje(plantilla, {
        clienteNombre: turno.cliente || 'amigo',
        servicio: turno.servicio,
        barbero: turno.barbero,
        fecha: this.extraerFechaCorta(turno.fecha),
        hora: this.extraerHora(turno.fecha),
      });

      this.whatsappService.enviarMensaje(telefono, mensaje);
      this.toastService.show('Reserva confirmada. Abriendo WhatsApp...', 'success');
    } catch (error) {
      console.error('Error confirmando solicitud web:', error);
      this.toastService.show('Error de conexión al confirmar la reserva.', 'error');
    } finally {
      this.procesandoAccion = false;
    }
  }

  async rechazarSolicitudWeb(turno: Turno) {
    if (this.procesandoAccion) return;
    this.procesandoAccion = true;

    try {
      await this.turnosService.actualizarTurno(turno.id, { estado: 'annulled' });
      this.toastService.show('Solicitud web rechazada', 'success');
    } catch (error) {
      console.error('Error rechazando solicitud web:', error);
      this.toastService.show('Error de conexión al rechazar la solicitud.', 'error');
    } finally {
      this.procesandoAccion = false;
    }
  }

  turnosTotalesRango = computed(() =>
    this.barberosConAgenda().reduce((acc, item) => acc.concat(item.turnos), [] as Turno[])
  );

  ingresosProyectadosRango = computed(() =>
    this.turnosTotalesRango().reduce((acc, t) => acc + Number(t.monto), 0)
  );

  isDetalleModalOpen = signal<boolean>(false);
  detalleSeleccionado = signal<Turno | null>(null);

  isEditModalOpen = signal<boolean>(false);
  editForm = this.fb.nonNullable.group({
    id: [0],
    cliente: ['', Validators.required],
    servicio: ['', Validators.required],
    barbero: ['', Validators.required],
    fecha: ['', Validators.required],
    hora: ['', Validators.required],
    monto: [0, [Validators.required, Validators.min(0)]],
  });

  confirmConfig = signal({
    isOpen: false,
    title: '',
    message: '',
    type: 'danger' as 'danger' | 'info',
    confirmText: '',
    action: () => {},
  });

  constructor() {
    this.editForm.get('servicio')?.valueChanges.subscribe(nombreServicio => {
      const servicioObj = this.servicios().find(s => s.nombre === nombreServicio);
      if (servicioObj) {
        this.editForm.patchValue({ monto: servicioObj.precio }, { emitEvent: false });
      }
    });
  }

  verDetalle(turno: Turno) {
    this.detalleSeleccionado.set(turno);
    this.isDetalleModalOpen.set(true);
  }

  cerrarDetalle() {
    this.isDetalleModalOpen.set(false);
  }

  abrirModalEditar(turno: Turno) {
    const d = this.parseDateStr(turno.fecha);
    let timeHtml = '12:00';

    if (turno.fecha && turno.fecha.includes(',')) {
      const timePart = turno.fecha.split(',')[1].trim();
      const match = timePart.match(/(\d{1,2}):(\d{2})/);
      if (match) {
        let hours = parseInt(match[1], 10);
        const minutes = match[2];
        if (timePart.toLowerCase().includes('p') && hours < 12) hours += 12;
        if (timePart.toLowerCase().includes('a') && hours === 12) hours = 0;
        timeHtml = `${hours.toString().padStart(2, '0')}:${minutes}`;
      }
    }

    this.editForm.patchValue(
      {
        id: turno.id,
        cliente: turno.cliente,
        servicio: turno.servicio,
        barbero: turno.barbero,
        monto: turno.monto,
        fecha: d ? `${d.year}-${d.month}-${d.day}` : this.hoyStrHtml(),
        hora: timeHtml,
      },
      { emitEvent: false }
    );
    this.isEditModalOpen.set(true);
  }

  async guardarEdicion() {
    if (this.procesandoAccion || this.editForm.invalid) return;
    const formValues = this.editForm.getRawValue();

    const [year, month, day] = formValues.fecha.split('-');
    const [hour, minute] = formValues.hora.split(':');
    const fechaObj = new Date(
      Number(year),
      Number(month) - 1,
      Number(day),
      Number(hour),
      Number(minute)
    );
    const fechaLlegada = fechaObj.toLocaleString('es-PE');

    this.procesandoAccion = true;
    try {
      await this.turnosService.actualizarTurno(formValues.id, {
        cliente: formValues.cliente,
        servicio: formValues.servicio,
        barbero: formValues.barbero,
        monto: formValues.monto,
        fecha: fechaLlegada,
      });

      this.toastService.show('Reserva actualizada correctamente', 'success');
      this.isEditModalOpen.set(false);
    } catch (error) {
      console.error('Error actualizando reserva:', error);
      this.toastService.show('Error de conexión al actualizar la reserva.', 'error');
    } finally {
      this.procesandoAccion = false;
    }
  }

  anularTurno(turno: Turno) {
    this.confirmConfig.set({
      isOpen: true,
      title: 'Anular Reserva',
      message: `¿Estás seguro de anular la reserva de ${turno.cliente || 'este cliente'}? Esta acción eliminará el turno de la agenda.`,
      type: 'danger',
      confirmText: 'Sí, Anular',
      action: async () => {
        if (this.procesandoAccion) return;
        this.procesandoAccion = true;

        try {
          await this.turnosService.actualizarTurno(turno.id, { estado: 'annulled' });

          // Solo libera si estaba en curso y no tiene otro corte activo
          if (
            turno.barbero &&
            turno.estado === 'in_progress' &&
            !this.tieneOtroCorteEnCurso(turno.barbero, turno.id)
          ) {
            const barberoObj = this.staffService
              .empleados()
              .find(e => this.mismoBarbero(e.nombre, turno.barbero));
            if (barberoObj) {
              try {
                await this.staffService.actualizarEmpleado(barberoObj.id, {
                  estado_asistencia: 'disponible',
                  ultima_vez_disponible: new Date().toISOString(),
                });
              } catch (errEstado) {
                console.warn('Reserva anulada, pero no se pudo liberar al barbero:', errEstado);
              }
            }
          }

          this.toastService.show('Reserva anulada exitosamente', 'success');
        } catch (error) {
          console.error('Error anulando reserva:', error);
          this.toastService.show('Error de conexión al anular la reserva.', 'error');
        } finally {
          this.procesandoAccion = false;
          this.cerrarConfirmacion();
        }
      },
    });
  }

  cerrarConfirmacion() {
    this.confirmConfig.update(c => ({ ...c, isOpen: false }));
  }
}