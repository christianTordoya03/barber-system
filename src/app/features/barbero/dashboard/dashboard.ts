import { Component, inject, signal, computed, OnInit, OnDestroy } from '@angular/core';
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
  templateUrl: './dashboard.html'
})
export class BarberoDashboardComponent implements OnInit, OnDestroy {
  private fb = inject(FormBuilder);
  private turnosService = inject(TurnosService);
  private staffService = inject(StaffService);
  private gastosService = inject(GastosService);
  private supabase = inject(SupabaseService);
  private toast = inject(ToastService);
  private catalogoService = inject(CatalogoService);
  private comisionesService = inject(ComisionesService);

  nombreCompleto = signal<string>('');
  nombreCorto = signal<string>('Barbero');
  empleadoId = signal<number | null>(null);

  serviciosDisponibles = this.catalogoService.servicios;

  isComisionModalOpen = signal<boolean>(false);
  nuevaComision = {
    tipo: 'propina' as 'propina' | 'producto' | 'servicio_extra',
    monto: null as number | null,
    descripcion: ''
  };

  listaComisiones = computed(() => {
    const idActual = this.empleadoId();
    if (idActual === null) return [];
    const fechaHoyStr = this.hoyStr();      
    return this.comisionesService.comisiones().filter(c => 
       Number(c.empleado_id) === Number(idActual) &&
       c.estado !== 'anulado' &&
       c.fecha === fechaHoyStr
    );
  });

  totalComisionesHoy = computed(() => {
    return this.listaComisiones().reduce((acc, curr) => acc + Number(curr.monto), 0);
  });

  miEstado = computed(() => {
    const emp = this.staffService.empleados().find(e => e.id === this.empleadoId());
    return emp?.estado_asistencia || 'descanso';
  });

  confirmConfig = signal({ isOpen: false, title: '', message: '', type: 'info' as 'info'|'danger', confirmText: '', action: () => {} });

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
    hora: ['10:00', Validators.required]
  });

  isEditModalOpen = signal<boolean>(false);
  editForm = this.fb.nonNullable.group({
    id: [0],
    cliente: ['', Validators.required],
    servicio: ['', Validators.required],
    fecha: ['', Validators.required],
    hora: ['', Validators.required],
    monto: [0, [Validators.required, Validators.min(0)]]
  });

  constructor() {
    this.editForm.get('servicio')?.valueChanges.subscribe(nombre => {
      const s = this.serviciosDisponibles().find(x => x.nombre === nombre);
      if (s) this.editForm.patchValue({ monto: s.precio }, { emitEvent: false });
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
      if (this.empleadoId() !== null) {
        this.comisionesService.cargarTodas();
      }
    }, 10000);
  }

  ngOnDestroy() { if (this.intervalId) clearInterval(this.intervalId); }

  async cargarDatosBarbero() {
    const { data: { session } } = await this.supabase.client.auth.getSession();
    
    if (!session?.user?.email) return;
    const { data: emp } = await this.supabase.client
      .from('empleados')
      .select('*')
      .eq('email', session.user.email)
      .maybeSingle();

    if (emp && emp.id !== undefined) {
      this.nombreCompleto.set(emp.nombre);
      this.nombreCorto.set(emp.nombre.split(' ')[0]);
      this.empleadoId.set(emp.id);
      this.comisionesService.cargarTodas();
    } else {
      this.toast.show('No se pudo cargar tu perfil. Revisa tu conexión.', 'error');
    }
  }

  // --- LÓGICA DE METAS SEMANALES ---
  private obtenerRangoSemanaActual() {
    const d = new Date();
    const dia = d.getDay() === 0 ? 7 : d.getDay();
    
    const lunes = new Date(d);
    lunes.setDate(d.getDate() - dia + 1);
    
    const domingo = new Date(lunes);
    domingo.setDate(lunes.getDate() + 6);

    const formatear = (fecha: Date) => {
      return `${fecha.getFullYear()}${(fecha.getMonth() + 1).toString().padStart(2, '0')}${fecha.getDate().toString().padStart(2, '0')}`;
    };

    return { inicioStr: formatear(lunes), finStr: formatear(domingo) };
  }

  totalGeneradoSemana = computed(() => {
    const { inicioStr, finStr } = this.obtenerRangoSemanaActual();
    
    return this.misTurnosTotales().filter(t => {
      if (t.estado !== 'completed' && t.estado !== 'finished') return false;
      const d = this.parseDateStr(t.fecha);
      if (d) {
        const itemStr = `${d.year}${d.month}${d.day}`;
        return itemStr >= inicioStr && itemStr <= finStr;
      }
      return false;
    }).reduce((acc, t) => acc + Number(t.monto), 0);
  });

  esExcepcionVIP = computed(() => {
    const nombreMin = this.nombreCompleto().toLowerCase();
    const vips = ['cesar', 'isaac', 'jefferson', 'jose', 'eduardo', 'axel', 'willder', 'wilder'];
    return vips.some(vip => nombreMin.includes(vip));
  });

  comisionPorcentaje = computed(() => {
    if (this.esExcepcionVIP()) return 50;
    return this.totalGeneradoSemana() >= 1200 ? 50 : 45;
  });

  // --- MODO PESIMISTA PARA ESTADO ---
  async cambiarMiEstado(nuevoEstado: 'disponible' | 'pausa') {
    const idActual = this.empleadoId();
    if (idActual === null) return;
    
    const payload: any = { estado_asistencia: nuevoEstado };
    if (nuevoEstado === 'disponible') payload.ultima_vez_disponible = new Date().toISOString();
    
    try {
      await this.staffService.actualizarEmpleado(idActual, payload);
      this.toast.show(`Estado cambiado a: ${nuevoEstado}`, 'success');
    } catch (error) {
      this.toast.show(`Error de conexión. No se cambió el estado.`, 'error');
    }
  }

  abrirModalComision() {
    this.nuevaComision = { tipo: 'propina', monto: null, descripcion: '' };
    this.isComisionModalOpen.set(true);
  }

  async guardarComision() {
    const com = this.nuevaComision;
    if (!com.monto || com.monto <= 0) {
      this.toast.show('Ingresa un monto válido', 'error');
      return;
    }
    const idActual = this.empleadoId();
    if (idActual !== null) {
      const res = await this.comisionesService.agregarComision({
        empleado_id: idActual,
        tipo: com.tipo,
        monto: Number(com.monto),
        descripcion: com.descripcion || (com.tipo === 'propina' ? 'Propina de cliente' : 'Ingreso extra'),
        fecha: this.hoyStr()
      });
      if (res) {
        this.toast.show('¡Ingreso extra registrado!', 'success');
        this.isComisionModalOpen.set(false);
      } else {
        this.toast.show('Error al registrar ingreso extra', 'error');
      }
    }
  }

  confirmarAnularComision(id: number) {
    this.confirmConfig.set({
      isOpen: true, title: 'Anular Registro', message: '¿Deseas anular este ingreso extra?', type: 'danger', confirmText: 'Sí, Anular',
      action: async () => {
        try {
          await this.comisionesService.anularComision(id);
          this.toast.show('Ingreso extra anulado', 'success');
        } catch (error) {
          this.toast.show('Error al anular ingreso', 'error');
        } finally {
          this.cerrarConfirmacion();
        }
      }
    });
  }

  private parseDateStr(fechaStr: string) {
    const match = fechaStr.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if (match) return { day: match[1].padStart(2, '0'), month: match[2].padStart(2, '0'), year: match[3] };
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
    return parseInt(`${d.year}${d.month}${d.day}`);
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

  misTurnosTotales = computed(() => this.turnosService.turnos().filter(t => t.barbero === this.nombreCompleto()));
  turnosDeHoy = computed(() => this.misTurnosTotales().filter(t => this.esFechaIgual(t.fecha, this.hoyStr())));
  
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
        const compHora = this.extraerHora(a.fecha).localeCompare(this.extraerHora(b.fecha));
        if (compHora !== 0) return compHora;
        return a.id - b.id; 
      });
  });

  turnoActual = computed(() => this.colaTrabajo().length > 0 ? this.colaTrabajo()[0] : null);
  turnosEnEspera = computed(() => this.colaTrabajo().slice(1));

  progresoActual = computed(() => {
    const turno = this.turnoActual();
    if (!turno || turno.estado !== 'in_progress' || !turno.horaInicio) return 0;
    const srv = this.serviciosDisponibles().find(s => s.nombre === turno.servicio);
    const duracionMinutos = srv?.duracion || 30;
    const inicioMs = new Date(turno.horaInicio).getTime();
    const transcurridoMin = (this.now() - inicioMs) / 60000;
    let prog = (transcurridoMin / duracionMinutos) * 100;
    return Math.min(Math.max(prog, 0), 100);
  });

  adelantosHoy = computed(() => {
    const idActual = this.empleadoId();
    if (idActual === null) return 0;
    return this.gastosService.gastos()
      .filter(g => g.empleado_id === idActual && g.estado === 'activo' && this.esFechaIgual(g.fecha, this.hoyStr()))
      .reduce((acc, g) => acc + Number(g.monto), 0);
  });

  deudaTotalAcumulada = computed(() => {
    const idActual = this.empleadoId();
    if (idActual === null) return 0;
    return this.gastosService.gastos()
      .filter(g => g.empleado_id === idActual && g.estado === 'activo')
      .reduce((acc, g) => acc + Number(g.monto), 0);
  });

  turnosAgenda = computed(() => {
  return this.misTurnosTotales()
    .filter(t => this.esFechaIgual(t.fecha, this.fechaSeleccionadaStr()))
    .sort((a, b) => {
      const prioridad = (estado: string) => {
        switch (estado) {
          case 'in_progress': return 1;
          case 'pending':     return 2;
          case 'finished':    return 3;
          case 'completed':   return 4;
          case 'annulled':    return 5;
          default:            return 6;
        }
      };
      const pA = prioridad(a.estado);
      const pB = prioridad(b.estado);
      if (pA !== pB) return pA - pB;

      const parsearFecha = (fechaStr: string) => {
        if (!fechaStr) return 0;
        const [fecha, hora] = fechaStr.split(', ');
        const [dia, mes, anio] = fecha.split('/');
        return new Date(`${anio}-${mes}-${dia}T${hora || '00:00:00'}`).getTime();
      };
      const tiempoA = parsearFecha(a.fecha);
      const tiempoB = parsearFecha(b.fecha);

      if (tiempoA === tiempoB) return a.id - b.id;
      return tiempoA - tiempoB; 
    });
  });

  dineroGeneradoHoy = computed(() => {
    const terminados = this.turnosDeHoy().filter(t => t.estado === 'finished' || t.estado === 'completed');
    return terminados.reduce((acc, t) => acc + Number(t.monto), 0);
  });

  comisionGanadaHoy = computed(() => (this.dineroGeneradoHoy() * this.comisionPorcentaje()) / 100);

  deudaTotalPendiente = computed(() => {
    const idActual = this.empleadoId();
    if (idActual === null) return 0;
    const gastosPendientes = this.gastosService.gastos()
      .filter(g => g.empleado_id === idActual && g.estado === 'activo');
    return gastosPendientes.reduce((acc, g) => acc + Number(g.monto), 0);
  });

  netoEstimadoHoy = computed(() => {
    const comisionCortes = (this.dineroGeneradoHoy() * this.comisionPorcentaje()) / 100;
    return (comisionCortes + this.totalComisionesHoy()) - this.deudaTotalAcumulada();
  });

  formatDateToDDMMYYYY(date: Date): string {
    const day = date.getDate().toString().padStart(2, '0');
    const month = (date.getMonth() + 1).toString().padStart(2, '0');
    const year = date.getFullYear();
    return `${day}/${month}/${year}`;
  }

  extraerHora(fechaCompleta: string): string {
    if (!fechaCompleta.includes(',')) return '--:--';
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
        fechaFormateada: this.formatDateToDDMMYYYY(fecha)
      });
    }
    this.diasSemana.set(semana);
  }

  seleccionarDia(fecha: Date) { this.diaSeleccionado.set(fecha); }

  tieneTurnos(fechaStr: string): boolean {
    return this.misTurnosTotales().some(t => this.esFechaIgual(t.fecha, fechaStr));
  }

  // --- MODO PESIMISTA PARA TURNOS ---
  async iniciarCorte(turno: Turno) {
    try {
      await this.turnosService.actualizarTurno(turno.id, { estado: 'in_progress', horaInicio: new Date().toISOString() });
      const idActual = this.empleadoId();
      if (idActual !== null) {
        await this.staffService.actualizarEmpleado(idActual, { estado_asistencia: 'ocupado' });
      }
      this.toast.show('Servicio Iniciado', 'success');
    } catch (error) {
      this.toast.show('Error al iniciar el corte. Verifica tu conexión.', 'error');
    }
  }

  confirmarTerminar(turno: Turno) {
    this.confirmConfig.set({
      isOpen: true, title: 'Terminar Servicio', message: `¿Terminar el corte de ${turno.cliente || 'este cliente'}?`, type: 'info', confirmText: 'Sí, Terminar',
      action: async () => {
        try {
          await this.turnosService.actualizarTurno(turno.id, { estado: 'finished' });
          const idActual = this.empleadoId();
          if (idActual !== null) {
            await this.staffService.actualizarEmpleado(idActual, { estado_asistencia: 'disponible', ultima_vez_disponible: new Date().toISOString() });
          }
          this.toast.show('Servicio finalizado exitosamente', 'success');
        } catch (error) {
          this.toast.show('Error de red al terminar el corte', 'error');
        } finally {
          this.cerrarConfirmacion();
        }
      }
    });
  }

  cerrarConfirmacion() { this.confirmConfig.update(c => ({ ...c, isOpen: false })); }

  abrirModalReserva() {
    this.reservaForm.patchValue({ fecha: this.getFechaActualLocal(), hora: this.getHoraActualLocal() });
    this.isReservaModalOpen.set(true);
  }

  async guardarReserva() {
    if (this.reservaForm.invalid) return;
    
    const val = this.reservaForm.getRawValue();
    const [year, month, day] = val.fecha.split('-');
    const [hour, minute] = val.hora.split(':');
    const fechaLlegada = `${day}/${month}/${year}, ${hour}:${minute}:00`;
    
    const srv = this.serviciosDisponibles().find(s => s.nombre === val.servicio);
    
    try {
      await this.turnosService.agregarTurno({ 
         id: Date.now(), servicio: val.servicio, barbero: this.nombreCompleto(), cliente: val.cliente?.trim() || 'De paso',
        monto: srv?.precio || 0, estado: 'pending', fecha: fechaLlegada, metodoPago: 'Pendiente'
      });
      this.toast.show('¡Reserva agendada!', 'success');
      this.isReservaModalOpen.set(false);
    } catch (error: any) {
      console.error('Error al iniciar turno:', error);
      
      if (error?.message === 'FUERA_DE_HORARIO') {
        // ACTUALIZADO: Mensaje cambiado a 11:30 PM
        this.toast.show('El horario ha finalizado. No se pueden crear turnos para hoy después de las 11:30 PM.', 'warning');
      } else if (error?.message === 'OFFLINE' || error?.message === 'TIMEOUT') {
        this.toast.show('Micro corte de internet. Por favor, presiona F5.', 'error');
      } else {
        this.toast.show('Error al iniciar el turno.', 'error');
      }
    }
  }

  abrirModalEditar(turno: Turno) {
    let fInput = this.getFechaActualLocal();
    let hInput = this.getHoraActualLocal();
    
    if (turno.fecha && turno.fecha.includes(',')) {
      const [fPart, hPart] = turno.fecha.split(',');
      const [d, m, y] = fPart.trim().split('/');
      if (d && m && y) fInput = `${y}-${m}-${d}`;
      if (hPart) hInput = hPart.trim().substring(0, 5);
    }
    
    this.editForm.patchValue({ id: turno.id, cliente: turno.cliente || '', servicio: turno.servicio, fecha: fInput, hora: hInput, monto: turno.monto });
    this.isEditModalOpen.set(true);
  }

  async guardarEdicion() {
    if (this.editForm.invalid) return;
    const val = this.editForm.getRawValue();
    const [y, m, d] = val.fecha.split('-');
    
    try {
      await this.turnosService.actualizarTurno(val.id, { cliente: val.cliente, servicio: val.servicio, fecha: `${d}/${m}/${y}, ${val.hora}:00`, monto: val.monto });
      this.toast.show('Cita actualizada', 'success');
      this.isEditModalOpen.set(false);
    } catch (error) {
      this.toast.show('Error al actualizar la cita', 'error');
    }
  }

  anularTurno(id: number) {
    this.confirmConfig.set({
      isOpen: true, title: '¿Anular cita?', message: 'Se cancelará el turno.', type: 'danger', confirmText: 'Sí, Anular',
      action: async () => {
        try {
          await this.turnosService.actualizarTurno(id, { estado: 'annulled' });
          this.toast.show('Turno anulado', 'success');
        } catch (error) {
          this.toast.show('Error de conexión al anular', 'error');
        } finally {
          this.cerrarConfirmacion();
        }
      }
    });
  }
}