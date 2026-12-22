import { Component, inject, signal, computed, effect, OnInit, OnDestroy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators, FormsModule } from '@angular/forms';
import { TurnosService } from '../../../core/services/turnos';
import { StaffService } from '../../../core/services/staff';
import { GastosService } from '../../../core/services/gastos';
import { SupabaseService } from '../../../core/supabase/supabase';
import { ToastService } from '../../../core/services/toast';
import { CatalogoService } from '../../../core/services/catalogo';
import { ComisionesService } from '../../../core/services/comisiones';
import { ModalConfirmComponent } from '../../../shared/ui/modal-confirm/modal-confirm';
import { Turno } from '../../../core/models/marina';

@Component({
  selector: 'app-barbero-dashboard',
  standalone: true,
  imports: [CommonModule, ModalConfirmComponent, ReactiveFormsModule, FormsModule],
  templateUrl: './dashboard.html',
})
export class BarberoDashboardComponent implements OnInit, OnDestroy {
  private fb = inject(FormBuilder);
  private turnosService = inject(TurnosService);
  public staffService = inject(StaffService);
  private gastosService = inject(GastosService);
  private supabase = inject(SupabaseService);
  private toast = inject(ToastService);
  private catalogoService = inject(CatalogoService);
  private comisionesService = inject(ComisionesService);

  nombreCompleto = signal<string>('');
  nombreCorto = signal<string>('Barbero');
  empleadoId = signal<number | null>(null);
  private comisionFallback = signal<number | null>(null);
  isLiberacionesOpen = signal<boolean>(false);

  serviciosDisponibles = this.catalogoService.servicios;

  private procesandoAccion = false;
  private guardandoReserva = false;
  private guardandoEdicion = false;
  private guardandoComision = false;

  isComisionModalOpen = signal<boolean>(false);
  nuevaComision = {
    tipo: 'propina' as 'propina' | 'producto' | 'servicio_extra',
    monto: null as number | null,
    descripcion: '',
  };

  private mismoBarbero(a?: string, b?: string): boolean {
    return (a || '').trim().toLowerCase() === (b || '').trim().toLowerCase();
  }

  private tieneOtroCorteEnCurso(excluirTurnoId: number): boolean {
    const nombre = this.nombreCompleto();
    if (!nombre) return false;
    return this.turnosService
      .turnos()
      .some(
        t =>
          t.id !== excluirTurnoId &&
          this.mismoBarbero(t.barbero, nombre) &&
          t.estado === 'in_progress'
      );
  }

  toggleLiberaciones() {
    const nuevoEstado = !this.isLiberacionesOpen();
    this.isLiberacionesOpen.set(nuevoEstado);
    if (nuevoEstado) {
      this.staffService.marcarLiberacionesLeidas();
    }
  }

  listaComisiones = computed(() => {
    const idActual = this.empleadoId();
    if (idActual === null) return [];
    const fechaHoyStr = this.hoyStr();
    return this.comisionesService
      .comisiones()
      .filter(
        c =>
          Number(c.empleado_id) === Number(idActual) &&
          c.estado !== 'anulado' &&
          this.esFechaIgual(c.fecha, fechaHoyStr)
      );
  });

  totalComisionesHoy = computed(() =>
    this.listaComisiones().reduce((acc, curr) => acc + Number(curr.monto), 0)
  );

  miEstado = computed(() => {
    const emp = this.staffService.empleados().find(e => e.id === this.empleadoId());
    return emp?.estado_asistencia || 'descanso';
  });

  // Posición exacta en la cola de atención (misma regla que orden-atencion.ts)
  miPosicionCola = computed<number | null>(() => {
    const idActual = this.empleadoId();
    if (idActual === null || this.miEstado() !== 'disponible') return null;

    const disponiblesOrdenados = this.staffService
      .empleados()
      .filter(e => e.rol === 'barbero' && e.activo && e.estado_asistencia === 'disponible')
      .sort((a, b) => {
        const timeA = a.ultima_vez_disponible ? new Date(a.ultima_vez_disponible).getTime() : 0;
        const timeB = b.ultima_vez_disponible ? new Date(b.ultima_vez_disponible).getTime() : 0;
        if (timeA !== timeB) return timeA - timeB;
        return (a.id || 0) - (b.id || 0);
      });

    const idx = disponiblesOrdenados.findIndex(e => Number(e.id) === Number(idActual));
    return idx >= 0 ? idx + 1 : null;
  });

  miPosicionTexto = computed<string>(() => {
    const pos = this.miPosicionCola();
    if (!pos) return '';
    const ordinales: Record<number, string> = {
      1: '1ro',
      2: '2do',
      3: '3ro',
      4: '4to',
      5: '5to',
      6: '6to',
      7: '7mo',
      8: '8vo',
      9: '9no',
      10: '10mo',
    };
    return ordinales[pos] || `${pos}°`;
  });

  confirmConfig = signal({
    isOpen: false,
    title: '',
    message: '',
    type: 'info' as 'info' | 'danger',
    confirmText: '',
    action: () => {},
  });

  hoyStr = signal<string>(this.formatDateToDDMMYYYY(new Date()));
  diasSemana = signal<any[]>([]);
  diaSeleccionado = signal<Date>(new Date());
  fechaSeleccionadaStr = computed(() => this.formatDateToDDMMYYYY(this.diaSeleccionado()));

  now = signal(Date.now());
  intervalId: any;

  isReservaModalOpen = signal<boolean>(false);
  reservaForm = this.fb.nonNullable.group({
    cliente: ['', Validators.required],
    servicio: ['', Validators.required],
    fecha: ['', Validators.required],
    hora: ['10:00', Validators.required],
  });

  isEditModalOpen = signal<boolean>(false);
  editForm = this.fb.nonNullable.group({
    id: [0],
    cliente: ['', Validators.required],
    servicio: ['', Validators.required],
    fecha: ['', Validators.required],
    hora: ['', Validators.required],
    monto: [0, [Validators.required, Validators.min(0)]],
  });

  constructor() {
    this.editForm.get('servicio')?.valueChanges.subscribe(nombre => {
      const s = this.serviciosDisponibles().find(x => x.nombre === nombre);
      if (s) this.editForm.patchValue({ monto: s.precio }, { emitEvent: false });
    });

    effect(() => {
      const email = this.supabase.session()?.user?.email?.trim().toLowerCase();
      const lista = this.staffService.empleados();
      if (email && lista.length > 0) {
        const emp = lista.find(e => (e.email || '').trim().toLowerCase() === email);
        if (emp?.id !== undefined) {
          this.nombreCompleto.set(emp.nombre);
          this.nombreCorto.set(emp.nombre.split(' ')[0]);
          this.empleadoId.set(emp.id);
        }
      }
    });

    effect(() => {
      if (this.supabase.syncTick() > 0 && this.empleadoId() === null) {
        this.cargarDatosBarbero();
      }
    });
  }

  ngOnInit() {
    this.generarSemana();
    this.cargarDatosBarbero();

    this.intervalId = setInterval(() => {
      this.now.set(Date.now());
      const fechaActualReal = this.formatDateToDDMMYYYY(new Date());
      if (this.hoyStr() !== fechaActualReal) {
        this.hoyStr.set(fechaActualReal);
        this.diaSeleccionado.set(new Date());
        this.generarSemana();
        this.staffService.cargarEmpleados();
      }
    }, 10000);
  }

  ngOnDestroy() {
    if (this.intervalId) clearInterval(this.intervalId);
  }

  async cargarDatosBarbero() {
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
        this.nombreCorto.set(empLocal.nombre.split(' ')[0]);
        this.empleadoId.set(empLocal.id);
        return;
      }

      const { data: emp, error } = await this.supabase.client
        .from('empleados')
        .select('*')
        .ilike('email', email)
        .maybeSingle();

      if (!error && emp && emp.id !== undefined) {
        this.nombreCompleto.set(emp.nombre);
        this.nombreCorto.set(emp.nombre.split(' ')[0]);
        this.empleadoId.set(emp.id);
        if (emp.comision !== undefined && emp.comision !== null) {
          this.comisionFallback.set(Number(emp.comision));
        }
        this.comisionesService.cargarTodas();
      } else if (error) {
        this.toast.show('No se pudo cargar tu perfil. Revisa tu conexión.', 'error');
      }
    } catch (e) {
      console.error('Error cargando datos del barbero:', e);
    }
  }

  // --- LÓGICA DE METAS Y COMISIÓN (dinámica desde Equipo de Trabajo) ---
  private obtenerRangoSemanaActual() {
    const d = new Date();
    const dia = d.getDay() === 0 ? 7 : d.getDay();

    const lunes = new Date(d);
    lunes.setDate(d.getDate() - dia + 1);

    const domingo = new Date(lunes);
    domingo.setDate(lunes.getDate() + 6);

    const formatear = (fecha: Date) =>
      `${fecha.getFullYear()}${(fecha.getMonth() + 1).toString().padStart(2, '0')}${fecha.getDate().toString().padStart(2, '0')}`;

    return { inicioStr: formatear(lunes), finStr: formatear(domingo) };
  }

  totalGeneradoSemana = computed(() => {
    const { inicioStr, finStr } = this.obtenerRangoSemanaActual();

    return this.misTurnosTotales()
      .filter(t => {
        if (t.estado !== 'completed' && t.estado !== 'finished') return false;
        const d = this.parseDateStr(t.fecha);
        if (d) {
          const itemStr = `${d.year}${d.month}${d.day}`;
          return itemStr >= inicioStr && itemStr <= finStr;
        }
        return false;
      })
      .reduce((acc, t) => acc + Number(t.monto), 0);
  });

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
    return this.staffService.calcularReglaComision(referencia, this.totalGeneradoSemana());
  });

  esExcepcionVIP = computed(() => this.reglaComision().esFijo50);

  comisionPorcentaje = computed(() => this.reglaComision().porcentaje);

  // --- MODO PESIMISTA PARA ESTADO (sin perder puesto por clic repetido) ---
  async cambiarMiEstado(nuevoEstado: 'disponible' | 'pausa') {
    if (this.procesandoAccion) return;
    if (this.miEstado() === nuevoEstado || this.miEstado() === 'ocupado') return;

    const idActual = this.empleadoId();
    if (idActual === null) return;

    const payload: any = { estado_asistencia: nuevoEstado };
    if (nuevoEstado === 'disponible') payload.ultima_vez_disponible = new Date().toISOString();

    this.procesandoAccion = true;
    try {
      await this.staffService.actualizarEmpleado(idActual, payload);
      this.toast.show(`Estado cambiado a: ${nuevoEstado}`, 'success');
    } catch (error) {
      this.toast.show('Error de conexión. No se cambió el estado.', 'error');
    } finally {
      this.procesandoAccion = false;
    }
  }

  abrirModalComision() {
    this.nuevaComision = { tipo: 'propina', monto: null, descripcion: '' };
    this.isComisionModalOpen.set(true);
  }

  async guardarComision() {
    if (this.guardandoComision) return;
    const com = this.nuevaComision;
    if (!com.monto || com.monto <= 0) {
      this.toast.show('Ingresa un monto válido', 'error');
      return;
    }
    const idActual = this.empleadoId();
    if (idActual === null) return;

    this.guardandoComision = true;
    try {
      const res = await this.comisionesService.agregarComision({
        empleado_id: idActual,
        tipo: com.tipo,
        monto: Number(com.monto),
        descripcion:
          com.descripcion || (com.tipo === 'propina' ? 'Propina de cliente' : 'Ingreso extra'),
        fecha: this.hoyStr(),
      });
      if (res) {
        this.toast.show('¡Ingreso extra registrado!', 'success');
        this.isComisionModalOpen.set(false);
      } else {
        this.toast.show('Error al registrar ingreso extra. Verifica tu conexión.', 'error');
      }
    } finally {
      this.guardandoComision = false;
    }
  }

  confirmarAnularComision(id: number) {
    this.confirmConfig.set({
      isOpen: true,
      title: 'Anular Registro',
      message: '¿Deseas anular este ingreso extra?',
      type: 'danger',
      confirmText: 'Sí, Anular',
      action: async () => {
        try {
          const ok = await this.comisionesService.anularComision(id);
          if (ok) {
            this.toast.show('Ingreso extra anulado', 'success');
          } else {
            this.toast.show('Error de conexión al anular ingreso', 'error');
          }
        } catch (error) {
          this.toast.show('Error al anular ingreso', 'error');
        } finally {
          this.cerrarConfirmacion();
        }
      },
    });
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

  getFechaActualLocal(): string {
    const d = new Date();
    const year = d.getFullYear();
    const month = (d.getMonth() + 1).toString().padStart(2, '0');
    const day = d.getDate().toString().padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  getHoraActualLocal(): string {
    const d = new Date();
    const hours = d.getHours().toString().padStart(2, '0');
    const minutes = d.getMinutes().toString().padStart(2, '0');
    return `${hours}:${minutes}`;
  }

  misTurnosTotales = computed(() => {
    const nombre = this.nombreCompleto();
    if (!nombre) return [];
    return this.turnosService.turnos().filter(t => this.mismoBarbero(t.barbero, nombre));
  });

  turnosDeHoy = computed(() =>
    this.misTurnosTotales().filter(t => this.esFechaIgual(t.fecha, this.hoyStr()))
  );

  colaTrabajo = computed(() => {
    const hoyVal = this.getValorFecha(this.hoyStr());
    return this.misTurnosTotales()
      .filter(t => {
        const turnoVal = this.getValorFecha(t.fecha);
        if (turnoVal > hoyVal) return false;
        return t.estado === 'pending' || t.estado === 'in_progress';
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
  });

  turnoActual = computed(() => (this.colaTrabajo().length > 0 ? this.colaTrabajo()[0] : null));
  turnosEnEspera = computed(() => this.colaTrabajo().slice(1));

  progresoActual = computed(() => {
    const turno = this.turnoActual();
    if (!turno || turno.estado !== 'in_progress' || !turno.horaInicio) return 0;
    const srv = this.serviciosDisponibles().find(s => s.nombre === turno.servicio);
    const duracionMinutos = srv?.duracion || 30;
    const inicioMs = new Date(turno.horaInicio).getTime();
    if (isNaN(inicioMs)) return 0;

    const transcurridoMin = (this.now() - inicioMs) / 60000;
    const prog = (transcurridoMin / duracionMinutos) * 100;
    return Math.min(Math.max(prog, 0), 100);
  });

  adelantosHoy = computed(() => {
    const idActual = this.empleadoId();
    if (idActual === null) return 0;
    return this.gastosService
      .gastos()
      .filter(
        g =>
          Number(g.empleado_id) === Number(idActual) &&
          g.estado === 'activo' &&
          this.esFechaIgual(g.fecha, this.hoyStr())
      )
      .reduce((acc, g) => acc + Number(g.monto), 0);
  });

  deudaTotalAcumulada = computed(() => {
    const idActual = this.empleadoId();
    if (idActual === null) return 0;
    return this.gastosService
      .gastos()
      .filter(g => Number(g.empleado_id) === Number(idActual) && g.estado === 'activo')
      .reduce((acc, g) => acc + Number(g.monto), 0);
  });

  turnosAgenda = computed(() => {
    return this.misTurnosTotales()
      .filter(t => this.esFechaIgual(t.fecha, this.fechaSeleccionadaStr()))
      .sort((a, b) => {
        const prioridad = (estado: string) => {
          switch (estado) {
            case 'in_progress':
              return 1;
            case 'pending':
              return 2;
            case 'finished':
              return 3;
            case 'completed':
              return 4;
            case 'annulled':
              return 5;
            default:
              return 6;
          }
        };
        const pA = prioridad(a.estado);
        const pB = prioridad(b.estado);
        if (pA !== pB) return pA - pB;

        const minA = this.obtenerMinutosDesdeFecha(a.fecha);
        const minB = this.obtenerMinutosDesdeFecha(b.fecha);
        if (minA !== minB) return minA - minB;

        return a.id - b.id;
      });
  });

  dineroGeneradoHoy = computed(() => {
    const terminados = this.turnosDeHoy().filter(
      t => t.estado === 'finished' || t.estado === 'completed'
    );
    return terminados.reduce((acc, t) => acc + Number(t.monto), 0);
  });

  comisionGanadaHoy = computed(() => (this.dineroGeneradoHoy() * this.comisionPorcentaje()) / 100);

  deudaTotalPendiente = computed(() => {
    const idActual = this.empleadoId();
    if (idActual === null) return 0;
    return this.gastosService
      .gastos()
      .filter(g => Number(g.empleado_id) === Number(idActual) && g.estado === 'activo')
      .reduce((acc, g) => acc + Number(g.monto), 0);
  });

  netoEstimadoHoy = computed(() => {
    const comisionCortes = (this.dineroGeneradoHoy() * this.comisionPorcentaje()) / 100;
    return comisionCortes + this.totalComisionesHoy() - this.deudaTotalAcumulada();
  });

  formatDateToDDMMYYYY(date: Date): string {
    const day = date.getDate().toString().padStart(2, '0');
    const month = (date.getMonth() + 1).toString().padStart(2, '0');
    const year = date.getFullYear();
    return `${day}/${month}/${year}`;
  }

  extraerHora(fechaCompleta: string): string {
    if (!fechaCompleta || !fechaCompleta.includes(',')) return '--:--';
    const timePart = fechaCompleta.split(',')[1].trim();
    const match = timePart.match(/(\d{1,2}):(\d{2})/);
    if (!match) return '--:--';
    let hours = parseInt(match[1], 10);
    const minutes = match[2];
    const esPM = timePart.toLowerCase().includes('p');
    const esAM = timePart.toLowerCase().includes('a');
    if (esPM && hours < 12) hours += 12;
    if (esAM && hours === 12) hours = 0;
    const ampm = hours >= 12 ? 'PM' : 'AM';
    let h12 = hours % 12;
    h12 = h12 ? h12 : 12;
    return `${h12}:${minutes} ${ampm}`;
  }

  generarSemana() {
    const hoy = new Date();
    const diaSemana = hoy.getDay() === 0 ? 7 : hoy.getDay();
    const primerDia = new Date(hoy);
    primerDia.setDate(hoy.getDate() - diaSemana + 1);

    const semana = [];
    const nombresDias = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

    for (let i = 0; i < 7; i++) {
      const fecha = new Date(primerDia);
      fecha.setDate(primerDia.getDate() + i);
      semana.push({
        fechaCompleta: fecha,
        diaNombre: nombresDias[fecha.getDay()],
        diaNumero: fecha.getDate(),
        esHoy: fecha.toDateString() === hoy.toDateString(),
        fechaFormateada: this.formatDateToDDMMYYYY(fecha),
      });
    }
    this.diasSemana.set(semana);
  }

  seleccionarDia(fecha: Date) {
    this.diaSeleccionado.set(fecha);
  }

  tieneTurnos(fechaStr: string): boolean {
    return this.misTurnosTotales().some(t => this.esFechaIgual(t.fecha, fechaStr));
  }

  // --- MODO PESIMISTA PARA TURNOS ---
  async iniciarCorte(turno: Turno) {
    if (this.procesandoAccion) return;
    this.procesandoAccion = true;

    try {
      await this.turnosService.actualizarTurno(turno.id, {
        estado: 'in_progress',
        horaInicio: new Date().toISOString(),
      });

      const idActual = this.empleadoId();
      if (idActual !== null) {
        try {
          await this.staffService.actualizarEmpleado(idActual, { estado_asistencia: 'ocupado' });
        } catch (errEstado) {
          console.warn('Corte iniciado, pero no se pudo cambiar estado del barbero:', errEstado);
        }
      }
      this.toast.show('Servicio Iniciado', 'success');
    } catch (error) {
      this.toast.show('Error al iniciar el corte. Verifica tu conexión.', 'error');
    } finally {
      this.procesandoAccion = false;
    }
  }

  confirmarTerminar(turno: Turno) {
    this.confirmConfig.set({
      isOpen: true,
      title: 'Terminar Servicio',
      message: `¿Terminar el corte de ${turno.cliente || 'este cliente'}?`,
      type: 'info',
      confirmText: 'Sí, Terminar',
      action: async () => {
        if (this.procesandoAccion) return;
        this.procesandoAccion = true;
        try {
          await this.turnosService.actualizarTurno(turno.id, { estado: 'finished' });
          const idActual = this.empleadoId();
          if (idActual !== null && !this.tieneOtroCorteEnCurso(turno.id)) {
            try {
              await this.staffService.actualizarEmpleado(idActual, {
                estado_asistencia: 'disponible',
                ultima_vez_disponible: new Date().toISOString(),
              });
            } catch (errEstado) {
              console.warn('Corte terminado, pero no se pudo liberar estado del barbero:', errEstado);
            }
          }
          this.toast.show('Servicio finalizado exitosamente', 'success');
        } catch (error) {
          this.toast.show('Error de red al terminar el corte', 'error');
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

  abrirModalReserva() {
    this.reservaForm.patchValue({
      fecha: this.getFechaActualLocal(),
      hora: this.getHoraActualLocal(),
    });
    this.isReservaModalOpen.set(true);
  }

  async guardarReserva() {
    if (this.guardandoReserva) return;
    if (this.reservaForm.invalid) return;

    const nombreBarbero = this.nombreCompleto();
    if (!nombreBarbero) {
      this.toast.show('Cargando tu perfil, intenta en un segundo.', 'warning');
      return;
    }

    const val = this.reservaForm.getRawValue();
    const [year, month, day] = val.fecha.split('-');
    const [hour, minute] = val.hora.split(':');
    const fechaLlegada = `${day}/${month}/${year}, ${hour}:${minute}:00`;

    const srv = this.serviciosDisponibles().find(s => s.nombre === val.servicio);
    this.guardandoReserva = true;

    try {
      await this.turnosService.agregarTurno({
        id: Date.now(),
        servicio: val.servicio,
        barbero: nombreBarbero,
        cliente: val.cliente?.trim() || 'De paso',
        monto: srv?.precio || 0,
        estado: 'pending',
        fecha: fechaLlegada,
        metodoPago: 'Pendiente',
      });
      this.toast.show('¡Reserva agendada!', 'success');
      this.isReservaModalOpen.set(false);
    } catch (error: any) {
      console.error('Error al crear reserva:', error);

      if (error?.message === 'FUERA_DE_HORARIO') {
        this.toast.show(
          'El horario ha finalizado. No se pueden crear turnos para hoy después de las 11:30 PM.',
          'warning'
        );
      } else if (error?.message === 'OFFLINE' || error?.message === 'TIMEOUT') {
        this.toast.show('Microcorte de internet. Verifica tu conexión e intenta de nuevo.', 'error');
      } else {
        this.toast.show('Error al agendar la reserva.', 'error');
      }
    } finally {
      this.guardandoReserva = false;
    }
  }

  abrirModalEditar(turno: Turno) {
    let fInput = this.getFechaActualLocal();
    let hInput = this.getHoraActualLocal();

    const d = this.parseDateStr(turno.fecha);
    if (d) {
      fInput = `${d.year}-${d.month}-${d.day}`;
    }

    if (turno.fecha && turno.fecha.includes(',')) {
      const timePart = turno.fecha.split(',')[1].trim();
      const match = timePart.match(/(\d{1,2}):(\d{2})/);
      if (match) {
        let hours = parseInt(match[1], 10);
        const minutes = match[2];
        if (timePart.toLowerCase().includes('p') && hours < 12) hours += 12;
        if (timePart.toLowerCase().includes('a') && hours === 12) hours = 0;
        hInput = `${hours.toString().padStart(2, '0')}:${minutes}`;
      }
    }

    this.editForm.patchValue(
      {
        id: turno.id,
        cliente: turno.cliente || '',
        servicio: turno.servicio,
        fecha: fInput,
        hora: hInput,
        monto: turno.monto,
      },
      { emitEvent: false }
    );
    this.isEditModalOpen.set(true);
  }

  async guardarEdicion() {
    if (this.guardandoEdicion) return;
    if (this.editForm.invalid) return;

    const val = this.editForm.getRawValue();
    const [y, m, d] = val.fecha.split('-');
    this.guardandoEdicion = true;

    try {
      await this.turnosService.actualizarTurno(val.id, {
        cliente: val.cliente,
        servicio: val.servicio,
        fecha: `${d}/${m}/${y}, ${val.hora}:00`,
        monto: val.monto,
      });
      this.toast.show('Cita actualizada', 'success');
      this.isEditModalOpen.set(false);
    } catch (error) {
      this.toast.show('Error al actualizar la cita', 'error');
    } finally {
      this.guardandoEdicion = false;
    }
  }

  anularTurno(id: number) {
    const turno = this.misTurnosTotales().find(t => t.id === id);

    this.confirmConfig.set({
      isOpen: true,
      title: '¿Anular cita?',
      message: 'Se cancelará el turno.',
      type: 'danger',
      confirmText: 'Sí, Anular',
      action: async () => {
        try {
          await this.turnosService.actualizarTurno(id, { estado: 'annulled' });

          const idActual = this.empleadoId();
          if (
            turno?.estado === 'in_progress' &&
            idActual !== null &&
            !this.tieneOtroCorteEnCurso(id)
          ) {
            try {
              await this.staffService.actualizarEmpleado(idActual, {
                estado_asistencia: 'disponible',
                ultima_vez_disponible: new Date().toISOString(),
              });
            } catch (errEstado) {
              console.warn('Turno anulado, pero no se pudo liberar estado del barbero:', errEstado);
            }
          }

          this.toast.show('Turno anulado', 'success');
        } catch (error) {
          this.toast.show('Error de conexión al anular', 'error');
        } finally {
          this.cerrarConfirmacion();
        }
      },
    });
  }
}