import { Component, computed, inject, signal, OnInit, OnDestroy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ModalDetalleComponent } from '../../../shared/ui/modal-detalle/modal-detalle';
import { ModalConfirmComponent } from '../../../shared/ui/modal-confirm/modal-confirm';
import { TurnosService } from '../../../core/services/turnos';
import { ToastService } from '../../../core/services/toast';
import { StaffService } from '../../../core/services/staff';
import { CatalogoService } from '../../../core/services/catalogo';
import { SupabaseService } from '../../../core/supabase/supabase';
import { ClientesService } from '../../../core/services/clientes';

@Component({
  selector: 'app-cobros',
  standalone: true,
  imports: [CommonModule, RouterModule, ModalDetalleComponent, ModalConfirmComponent, ReactiveFormsModule],
  templateUrl: './cobros.html',
})
export class CobrosComponent implements OnInit, OnDestroy {
  private fb = inject(FormBuilder);
  private turnosService = inject(TurnosService);
  private toastService = inject(ToastService);
  private staffService = inject(StaffService);
  private catalogoService = inject(CatalogoService);
  private supabase = inject(SupabaseService);
  private clientesService = inject(ClientesService);

  barberos = computed(() =>
    this.staffService.empleados().filter(e => e.rol === 'barbero' && e.activo)
  );
  servicios = this.catalogoService.servicios;
  esAdmin = signal<boolean>(false);
  isProcesandoCobro = signal<boolean>(false);
  clienteAsociado = signal<any>(null);

  hoyStr = signal<string>(this.formatDateToDDMMYYYY(new Date()));

  searchTerm = signal<string>('');
  searchBarbero = signal<string>('');
  currentPage = signal<number>(1);
  pageSize = 10;

  now = signal(Date.now());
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

  async ngOnInit() {
    this.intervalId = setInterval(() => {
      this.now.set(Date.now());
      const fechaActualReal = this.formatDateToDDMMYYYY(new Date());
      if (this.hoyStr() !== fechaActualReal) {
        this.hoyStr.set(fechaActualReal);
      }
    }, 10000);

    const rol = await this.supabase.obtenerRolActual();
    this.esAdmin.set(rol === 'admin');
  }

  ngOnDestroy() {
    if (this.intervalId) clearInterval(this.intervalId);
  }

  formatDateToDDMMYYYY(date: Date): string {
    const day = date.getDate().toString().padStart(2, '0');
    const month = (date.getMonth() + 1).toString().padStart(2, '0');
    const year = date.getFullYear();
    return `${day}/${month}/${year}`;
  }

  private parseDateStr(fechaStr: string) {
    const match = fechaStr.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if (match) {
      return {
        day: match[1].padStart(2, '0'),
        month: match[2].padStart(2, '0'),
        year: match[3],
      };
    }
    return null;
  }

  private esFechaIgual(fechaBD: string, fechaFormateada: string): boolean {
    const d = this.parseDateStr(fechaBD);
    if (!d) return false;
    return `${d.day}/${d.month}/${d.year}` === fechaFormateada;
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

  barberoSeleccionadoParaCobro = signal<string>('');

  turnosParaCobrar = computed(() => {
    const hoyVal = this.getValorFecha(this.hoyStr());
    const filtrados = this.turnosService.turnos().filter(t => {
      const turnoVal = this.getValorFecha(t.fecha);
      if (turnoVal > hoyVal) return false;
      return (
        t.estado === 'pending' ||
        t.estado === 'in_progress' ||
        t.estado === 'finished'
      );
    });

    return filtrados.sort((a, b) => {
      const getPriority = (estado: string) => {
        if (estado === 'finished') return 1;
        if (estado === 'in_progress') return 2;
        if (estado === 'pending') return 3;
        return 4;
      };

      const pA = getPriority(a.estado);
      const pB = getPriority(b.estado);

      if (pA !== pB) return pA - pB;
      return a.id - b.id;
    });
  });

  turnosParaCobrarFiltrados = computed(() => {
    const filtro = this.barberoSeleccionadoParaCobro();
    const todos = this.turnosParaCobrar();
    if (!filtro) return todos;
    return todos.filter(t => this.mismoBarbero(t.barbero, filtro));
  });

  turnosLista = computed(() => {
    const hoyVal = this.getValorFecha(this.hoyStr());

    const filtrados = this.turnosService.turnos().filter(t => {
      const turnoVal = this.getValorFecha(t.fecha);
      if (turnoVal > hoyVal) return false;
      if (turnoVal === hoyVal) return true;
      return (
        t.estado === 'pending' ||
        t.estado === 'in_progress' ||
        t.estado === 'finished'
      );
    });

    return filtrados.sort((a, b) => {
      const getPriority = (estado: string) => {
        if (estado === 'finished') return 1;
        if (estado === 'in_progress') return 2;
        if (estado === 'pending') return 3;
        if (estado === 'completed') return 4;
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

  turnosFiltradosBusqueda = computed(() => {
    const term = this.searchTerm().toLowerCase();
    const barberoFiltro = this.searchBarbero();
    let lista = this.turnosLista();

    if (barberoFiltro) {
      lista = lista.filter(t => this.mismoBarbero(t.barbero, barberoFiltro));
    }
    if (term) {
      lista = lista.filter(
        t =>
          t.cliente?.toLowerCase().includes(term) ||
          t.servicio?.toLowerCase().includes(term)
      );
    }
    return lista;
  });

  paginatedTurnos = computed(() => {
    const startIndex = (this.currentPage() - 1) * this.pageSize;
    return this.turnosFiltradosBusqueda().slice(startIndex, startIndex + this.pageSize);
  });

  totalPages = computed(
    () => Math.ceil(this.turnosFiltradosBusqueda().length / this.pageSize) || 1
  );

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

  nextPage() {
    if (this.currentPage() < this.totalPages()) this.currentPage.update(p => p + 1);
  }

  prevPage() {
    if (this.currentPage() > 1) this.currentPage.update(p => p - 1);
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
    const prog = (transcurridoMin / duracionMinutos) * 100;
    return Math.min(Math.max(prog, 0), 100);
  }

  getTiempoRestante(turno: any): string {
    if (turno.estado !== 'in_progress' || !turno.horaInicio) return '';
    const duracionMinutos = this.getDuracionServicio(turno.servicio);
    const inicioMs = new Date(turno.horaInicio).getTime();
    if (isNaN(inicioMs)) return '';

    const transcurridoMin = (this.now() - inicioMs) / 60000;
    const restante = duracionMinutos - transcurridoMin;
    if (restante > 0) return `Faltan ~${Math.ceil(restante)} min`;
    return `Retrasado ~${Math.ceil(Math.abs(restante))} min`;
  }

  cobroForm = this.fb.nonNullable.group({
    barberoFiltro: [''],
    turnoId: ['', Validators.required],
    formaPago: ['', Validators.required],
    esPagoMixto: [false],
    formaPago2: [''],
    montoPago1: [0, [Validators.min(0)]],
  });

  servicioSeleccionado = signal<string>('');
  precioSeleccionado = signal<number | null>(null);

  isDetalleModalOpen = signal<boolean>(false);
  detalleSeleccionado = signal<any>(null);

  isEditModalOpen = signal<boolean>(false);
  editForm = this.fb.nonNullable.group({
    id: [0],
    cliente: ['', Validators.required],
    servicio: ['', Validators.required],
    barbero: ['', Validators.required],
    monto: [0, [Validators.required, Validators.min(0)]],
    metodoPago: ['Yape', Validators.required],
  });

  isEditPendienteModalOpen = signal<boolean>(false);
  editPendienteForm = this.fb.nonNullable.group({
    id: [0],
    cliente: ['', Validators.required],
    servicio: ['', Validators.required],
    barbero: ['', Validators.required],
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
    this.cobroForm.get('barberoFiltro')?.valueChanges.subscribe(val => {
      this.barberoSeleccionadoParaCobro.set(val);
      const turnoSeleccionadoId = Number(this.cobroForm.get('turnoId')?.value);
      if (turnoSeleccionadoId) {
        const turnoValido = this.turnosParaCobrarFiltrados().find(
          t => t.id === turnoSeleccionadoId
        );
        if (!turnoValido) {
          this.cobroForm.patchValue({ turnoId: '' }, { emitEvent: false });
          this.servicioSeleccionado.set('');
          this.precioSeleccionado.set(null);
        }
      }
    });

    this.cobroForm.get('turnoId')?.valueChanges.subscribe(id => {
      const turno = this.turnosParaCobrar().find(t => t.id === Number(id));
      if (turno) {
        this.servicioSeleccionado.set(turno.servicio);
        this.precioSeleccionado.set(turno.monto);

        const cliente = this.clientesService
          .clientes()
          .find(
            c =>
              (c.nombre || '').trim().toLowerCase() ===
              (turno.cliente || '').trim().toLowerCase()
          );
        this.clienteAsociado.set(cliente || null);
      } else {
        this.servicioSeleccionado.set('');
        this.precioSeleccionado.set(null);
        this.clienteAsociado.set(null);
      }
    });

    this.editForm.get('servicio')?.valueChanges.subscribe(nombreServicio => {
      const servicioObj = this.servicios().find(s => s.nombre === nombreServicio);
      if (servicioObj) {
        this.editForm.patchValue({ monto: servicioObj.precio }, { emitEvent: false });
      }
    });

    this.editPendienteForm.get('servicio')?.valueChanges.subscribe(nombreServicio => {
      const servicioObj = this.servicios().find(s => s.nombre === nombreServicio);
      if (servicioObj) {
        this.editPendienteForm.patchValue({ monto: servicioObj.precio }, { emitEvent: false });
      }
    });
  }

  getMontoRestante(): number {
    const total = this.precioSeleccionado() || 0;
    const pagado1 = this.cobroForm.get('montoPago1')?.value || 0;
    const restante = total - pagado1;
    return restante > 0 ? restante : 0;
  }

  iniciarTurnoManual(id: number) {
    const turno = this.turnosService.turnos().find(t => t.id === id);
    if (!turno) return;

    const tieneEnCurso = this.turnosService.turnos().some(
      t =>
        this.mismoBarbero(t.barbero, turno.barbero) &&
        t.estado === 'in_progress' &&
        t.id !== id
    );

    const ejecutarInicio = async () => {
      try {
        await this.turnosService.actualizarTurno(id, {
          estado: 'in_progress',
          horaInicio: new Date().toISOString(),
        });
        const barberoObj = this.staffService
          .empleados()
          .find(e => this.mismoBarbero(e.nombre, turno.barbero));
        if (barberoObj) {
          try {
            await this.staffService.actualizarEmpleado(barberoObj.id, {
              estado_asistencia: 'ocupado',
            });
          } catch (errEstado) {
            console.warn('Turno iniciado, pero no se pudo actualizar estado del barbero:', errEstado);
          }
        }
        this.toastService.show(`Servicio de ${turno.barbero} iniciado.`, 'success');
      } catch (error) {
        console.error('Error al iniciar turno:', error);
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
        action: ejecutarInicio,
      });
    } else {
      ejecutarInicio();
    }
  }

  async realizarCobro() {
    if (this.isProcesandoCobro()) return;
    if (this.cobroForm.invalid) {
      this.cobroForm.markAllAsTouched();
      return;
    }

    const formVals = this.cobroForm.getRawValue();
    let formaPagoFinal = formVals.formaPago;

    if (formVals.esPagoMixto) {
      if (!formVals.formaPago || !formVals.formaPago2 || formVals.montoPago1 <= 0) {
        this.toastService.show(
          'Complete todos los métodos y montos para el pago dividido',
          'error'
        );
        return;
      }
      const monto2 = this.getMontoRestante();
      formaPagoFinal = `${formVals.formaPago} (S/ ${formVals.montoPago1}) + ${formVals.formaPago2} (S/ ${monto2})`;
    }

    const turnoId = Number(formVals.turnoId);
    const turno = this.turnosService.turnos().find(t => t.id === turnoId);
    const estadoPrevio = turno?.estado;
    this.isProcesandoCobro.set(true);

    try {
      const fechaActual = new Date().toLocaleString('es-PE');

      // Único UPDATE controlado (evita doble auditoría)
      await this.turnosService.actualizarTurno(turnoId, {
        estado: 'completed',
        fecha: fechaActual,
        metodoPago: formaPagoFinal,
      });

      const clienteAsoc = this.clienteAsociado();
      if (clienteAsoc && clienteAsoc.id) {
        const puntos = clienteAsoc.puntos_acumulados || 0;
        const visitas = clienteAsoc.visitas_totales || 0;

        if (puntos >= 5) {
          this.toastService.show(
            `¡Corte gratis canjeado para ${clienteAsoc.nombre}! Sellos reiniciados.`,
            'success'
          );
        } else {
          this.toastService.show(
            `Genial, ${clienteAsoc.nombre} ahora tiene ${puntos + 1} sello(s).`,
            'success'
          );
        }
        this.clientesService.registrarVisitaYSumarPuntos(clienteAsoc.id, puntos, visitas);
      }

      // Solo libera si se cobró directo desde 'in_progress' y no tiene otro corte activo.
      // Si ya estaba 'finished', conserva su posición original en la fila.
      if (
        turno &&
        turno.barbero &&
        estadoPrevio === 'in_progress' &&
        !this.tieneOtroCorteEnCurso(turno.barbero, turnoId)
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
            console.warn('Cobro guardado, pero no se pudo liberar al barbero:', errEstado);
          }
        }
      }

      this.toastService.show(
        'Servicio cobrado y guardado en la nube correctamente',
        'success'
      );
      this.cobroForm.reset({
        barberoFiltro: '',
        turnoId: '',
        formaPago: '',
        esPagoMixto: false,
        formaPago2: '',
        montoPago1: 0,
      });
      this.servicioSeleccionado.set('');
      this.precioSeleccionado.set(null);
      this.clienteAsociado.set(null);
    } catch (error: any) {
      console.error('Error de red al cobrar:', error);
      if (error?.message === 'OFFLINE' || error?.message === 'TIMEOUT') {
        this.toastService.show(
          'Microcorte de internet. Verifica tu conexión e intenta de nuevo.',
          'error'
        );
      } else {
        this.toastService.show(
          'Error de conexión: El cobro no se guardó en la nube.',
          'error'
        );
      }
    } finally {
      this.isProcesandoCobro.set(false);
    }
  }

  verDetalle(id: number) {
    const cobro = this.turnosLista().find(c => c.id === id);
    if (cobro) {
      this.detalleSeleccionado.set(cobro);
      this.isDetalleModalOpen.set(true);
    }
  }

  cerrarDetalle() {
    this.isDetalleModalOpen.set(false);
    setTimeout(() => this.detalleSeleccionado.set(null), 300);
  }

  abrirModalEditar(id: number) {
    const mov = this.turnosLista().find(m => m.id === id);
    if (!mov) return;

    if (mov.estado === 'completed' && !this.esAdmin()) {
      this.toastService.show(
        'Seguridad: Acción denegada. El ticket ya fue cobrado y está cerrado.',
        'error'
      );
      return;
    }

    if (
      mov.estado === 'pending' ||
      mov.estado === 'in_progress' ||
      mov.estado === 'finished'
    ) {
      this.editPendienteForm.patchValue(
        {
          id: mov.id,
          cliente: mov.cliente,
          servicio: mov.servicio,
          barbero: mov.barbero,
          monto: mov.monto,
        },
        { emitEvent: false }
      );
      this.isEditPendienteModalOpen.set(true);
    } else {
      this.editForm.patchValue(
        {
          id: mov.id,
          cliente: mov.cliente,
          servicio: mov.servicio,
          barbero: mov.barbero,
          monto: mov.monto,
          metodoPago: mov.metodoPago || 'Efectivo',
        },
        { emitEvent: false }
      );
      this.isEditModalOpen.set(true);
    }
  }

  abrirModalEditarPendiente(id: number) {
    const turno = this.turnosLista().find(t => t.id === id);
    if (turno) {
      this.editPendienteForm.patchValue(
        {
          id: turno.id,
          barbero: turno.barbero,
          cliente: turno.cliente,
          servicio: turno.servicio,
          monto: turno.monto,
        },
        { emitEvent: false }
      );
      this.isEditPendienteModalOpen.set(true);
    }
  }

  async guardarEdicion() {
    if (this.editForm.invalid) return;
    const val = this.editForm.getRawValue();
    try {
      await this.turnosService.actualizarTurno(val.id, {
        cliente: val.cliente,
        servicio: val.servicio,
        barbero: val.barbero,
        monto: val.monto,
        metodoPago: val.metodoPago,
      });
      this.toastService.show('Cobro editado correctamente', 'success');
      this.isEditModalOpen.set(false);
    } catch (error) {
      console.error('Error editando cobro:', error);
      this.toastService.show('Error al guardar edición. Verifica tu internet.', 'error');
    }
  }

  async guardarEdicionPendiente() {
    if (this.editPendienteForm.invalid) return;
    const val = this.editPendienteForm.getRawValue();
    try {
      await this.turnosService.actualizarTurno(val.id, {
        cliente: val.cliente,
        servicio: val.servicio,
        barbero: val.barbero,
        monto: val.monto,
      });
      this.toastService.show('Turno actualizado correctamente', 'success');
      this.isEditPendienteModalOpen.set(false);
    } catch (error) {
      console.error('Error actualizando turno:', error);
      this.toastService.show(
        'Error al guardar actualización. Verifica tu internet.',
        'error'
      );
    }
  }

  anularCobro(id: number) {
    const turno = this.turnosService.turnos().find(t => t.id === id);

    if (
      turno &&
      (turno.estado === 'in_progress' ||
        turno.estado === 'finished' ||
        turno.estado === 'completed') &&
      !this.esAdmin()
    ) {
      this.toastService.show(
        'Seguridad: Acción denegada. Solo el Administrador puede anular operaciones iniciadas o cobradas.',
        'error'
      );
      return;
    }

    const esPendiente = turno?.estado === 'pending' || turno?.estado === 'in_progress';

    this.confirmConfig.set({
      isOpen: true,
      title: esPendiente ? 'Cancelar Turno' : 'Anular Cobro',
      message: esPendiente
        ? '¿Es seguro de cancelar este servicio?'
        : '¿Es seguro de anular este registro?',
      type: 'danger',
      confirmText: esPendiente ? 'Sí, Cancelar' : 'Sí, Anular',
      action: async () => {
        try {
          await this.turnosService.actualizarTurno(id, { estado: 'annulled' });

          // Solo libera si estaba en curso y no tiene otro corte activo
          if (
            turno &&
            turno.barbero &&
            turno.estado === 'in_progress' &&
            !this.tieneOtroCorteEnCurso(turno.barbero, id)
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
                console.warn('Anulación guardada, pero no se pudo liberar al barbero:', errEstado);
              }
            }
          }

          this.toastService.show(
            esPendiente ? 'Turno cancelado exitosamente' : 'Cobro anulado exitosamente',
            'success'
          );
        } catch (error) {
          console.error('Error al anular:', error);
          this.toastService.show('Error al anular. Verifica tu conexión.', 'error');
        } finally {
          this.cerrarConfirmacion();
        }
      },
    });
  }

  restaurarCobro(id: number) {
    if (!this.esAdmin()) {
      this.toastService.show(
        'Seguridad: Solo el administrador puede restaurar registros anulados.',
        'error'
      );
      return;
    }

    this.confirmConfig.set({
      isOpen: true,
      title: 'Restaurar Cobro',
      message: '¿Deseas deshacer la anulación y restaurar este registro a la caja?',
      type: 'info',
      confirmText: 'Sí, Restaurar',
      action: async () => {
        try {
          await this.turnosService.actualizarTurno(id, { estado: 'completed' });
          this.toastService.show('Cobro restaurado exitosamente', 'success');
        } catch (error) {
          console.error('Error al restaurar:', error);
          this.toastService.show('Error al restaurar. Verifica tu conexión.', 'error');
        } finally {
          this.cerrarConfirmacion();
        }
      },
    });
  }

  cerrarConfirmacion() {
    this.confirmConfig.update(c => ({ ...c, isOpen: false }));
  }
}