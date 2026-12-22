import { effect, inject, Injectable, signal } from '@angular/core';
import { RealtimeChannel } from '@supabase/supabase-js';
import { SupabaseService } from '../supabase/supabase';
import { ToastService } from './toast';
import { Empleado, TrabajoPortafolio } from '../models/marina';

export interface LiberacionTurno {
  id: string;
  empleadoId: number;
  nombre: string;
  horaIso: string;
  horaTexto: string;
}

export interface ReglaComisionResultado {
  porcentaje: number;
  esFijo50: boolean;
  metaAlcanzada: boolean;
  faltaParaMeta: number;
}

@Injectable({ providedIn: 'root' })
export class StaffService {
  private supabase = inject(SupabaseService);
  private toast = inject(ToastService);

  empleados = signal<Empleado[]>([]);
  liberacionesHoy = signal<LiberacionTurno[]>([]);
  liberacionesNoLeidas = signal<number>(0);

  private channel: RealtimeChannel | null = null;
  private reconnectTimer: any = null;
  private debounceTimer: any = null;
  private requestSeq = 0;
  private lastAutoResetDay = '';
  private inicializado = false;
  private notificadosSet = new Set<string>();
  private diaStorageActual = '';

  constructor() {
    this.cargarHistorialLocal();
    this.cargarEmpleados();
    this.conectarRealTime();

    effect(() => {
      const tick = this.supabase.syncTick();
      if (tick > 0) {
        this.programarRecarga(150);
        this.asegurarCanalVivo();
      }
    });
  }

  public obtenerComisionBase(emp?: Pick<Empleado, 'comision'> | null): number {
    const val = Number(emp?.comision);
    return Number.isFinite(val) && val > 0 ? val : 45;
  }

  public calcularReglaComision(
    emp: Pick<Empleado, 'comision'> | null | undefined,
    totalGenerado: number,
    metaSemanal = 1200
  ): ReglaComisionResultado {
    const base = this.obtenerComisionBase(emp);

    if (base >= 50) {
      return {
        porcentaje: base,
        esFijo50: true,
        metaAlcanzada: true,
        faltaParaMeta: 0,
      };
    }

    const alcanzoMeta = totalGenerado >= metaSemanal;
    return {
      porcentaje: alcanzoMeta ? 50 : base,
      esFijo50: false,
      metaAlcanzada: alcanzoMeta,
      faltaParaMeta: alcanzoMeta ? 0 : Math.max(0, metaSemanal - totalGenerado),
    };
  }

  private obtenerClaveDia(): string {
    const d = new Date();
    return `${d.getFullYear()}-${(d.getMonth() + 1).toString().padStart(2, '0')}-${d.getDate().toString().padStart(2, '0')}`;
  }

  private esDeHoy(isoStr?: string | null): boolean {
    if (!isoStr) return false;
    const d = new Date(isoStr);
    if (isNaN(d.getTime())) return false;
    return d.toDateString() === new Date().toDateString();
  }

  private formatearHora(isoStr: string): string {
    const d = new Date(isoStr);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleTimeString('es-PE', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
  }

  private enPanelInterno(): boolean {
    if (typeof window === 'undefined') return false;
    const path = window.location.pathname || '';
    return path.startsWith('/admin') || path.startsWith('/barbero');
  }

  private cargarHistorialLocal() {
    if (typeof window === 'undefined') return;
    const hoyKey = this.obtenerClaveDia();
    this.diaStorageActual = hoyKey;
    const storageKey = `el_serbio_liberaciones_${hoyKey}`;

    try {
      // Limpia llaves de días anteriores
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i);
        if (k && k.startsWith('el_serbio_liberaciones_') && k !== storageKey) {
          localStorage.removeItem(k);
        }
      }

      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as LiberacionTurno[];
        if (Array.isArray(parsed)) {
          this.liberacionesHoy.set(parsed);
          parsed.forEach(item => this.notificadosSet.add(item.id));
        }
      }
    } catch {
      // Ignora errores de almacenamiento privado
    }
  }

  private guardarHistorialLocal(lista: LiberacionTurno[]) {
    if (typeof window === 'undefined') return;
    const hoyKey = this.obtenerClaveDia();
    if (this.diaStorageActual !== hoyKey) {
      this.diaStorageActual = hoyKey;
      this.notificadosSet.clear();
    }
    try {
      localStorage.setItem(`el_serbio_liberaciones_${hoyKey}`, JSON.stringify(lista.slice(0, 40)));
    } catch {
      // Ignora cuota llena
    }
  }

  private registrarLiberacion(emp: Empleado, horaIso: string, emitirToast: boolean) {
    if (!emp?.id || !horaIso || !this.esDeHoy(horaIso)) return;

    const clave = `${emp.id}_${horaIso}`;
    const horaTexto = this.formatearHora(horaIso);
    const primerNombre = (emp.nombre || 'Barbero').trim().split(' ')[0];

    this.notificadosSet.add(clave);

    this.liberacionesHoy.update(actuales => {
      if (actuales.some(item => item.id === clave)) return actuales;
      const nueva: LiberacionTurno = {
        id: clave,
        empleadoId: emp.id,
        nombre: emp.nombre,
        horaIso,
        horaTexto,
      };
      const ordenada = [nueva, ...actuales]
        .filter(item => this.esDeHoy(item.horaIso))
        .sort((a, b) => new Date(b.horaIso).getTime() - new Date(a.horaIso).getTime())
        .slice(0, 40);
      this.guardarHistorialLocal(ordenada);
      return ordenada;
    });

    if (emitirToast && this.enPanelInterno()) {
      this.liberacionesNoLeidas.update(n => n + 1);
      const emailActual = this.supabase.session()?.user?.email?.trim().toLowerCase();
      const esElMismoBarbero =
        !!emailActual && emailActual === (emp.email || '').trim().toLowerCase();

      const mensaje = esElMismoBarbero
        ? `Tu turno fue liberado · ${horaTexto}`
        : `${primerNombre} liberó turno · ${horaTexto}`;

      this.toast.showInfo(mensaje, 6500);
    }
  }

  public marcarLiberacionesLeidas() {
    this.liberacionesNoLeidas.set(0);
  }

  private programarRecarga(ms = 250) {
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    this.debounceTimer = setTimeout(() => {
      this.cargarEmpleados();
    }, ms);
  }

  async cargarEmpleados() {
    const seq = ++this.requestSeq;
    try {
      const bsId = await this.supabase.obtenerBarbershopId();
      const { data, error } = await this.supabase.client
        .from('empleados')
        .select('*')
        .eq('barbershop_id', bsId)
        .order('id', { ascending: true });

      if (error || !data) return;

      const empleadosLista = data as Empleado[];

      if (seq === this.requestSeq) {
        const anteriores = this.empleados();
        const hoyKey = this.obtenerClaveDia();

        if (this.diaStorageActual !== hoyKey) {
          this.diaStorageActual = hoyKey;
          this.notificadosSet.clear();
          this.liberacionesHoy.set([]);
          this.liberacionesNoLeidas.set(0);
        }

        if (!this.inicializado) {
          this.inicializado = true;
          // Sembrado silencioso del registro del día (sin disparar popups al abrir la app)
          for (const emp of empleadosLista) {
            if (
              emp.rol === 'barbero' &&
              emp.activo !== false &&
              emp.ultima_vez_disponible &&
              this.esDeHoy(emp.ultima_vez_disponible)
            ) {
              this.registrarLiberacion(emp, emp.ultima_vez_disponible, false);
            }
          }
        } else {
          // Detección en tiempo real (o tras desbloquear el celular)
          for (const emp of empleadosLista) {
            if (
              emp.rol !== 'barbero' ||
              emp.activo === false ||
              emp.estado_asistencia !== 'disponible' ||
              !emp.ultima_vez_disponible ||
              !this.esDeHoy(emp.ultima_vez_disponible)
            ) {
              continue;
            }

            const clave = `${emp.id}_${emp.ultima_vez_disponible}`;
            if (this.notificadosSet.has(clave)) continue;

            const prev = anteriores.find(a => a.id === emp.id);
            const cambioADisponible =
              !prev ||
              prev.estado_asistencia !== 'disponible' ||
              prev.ultima_vez_disponible !== emp.ultima_vez_disponible;

            if (cambioADisponible) {
              this.registrarLiberacion(emp, emp.ultima_vez_disponible, true);
            }
          }
        }

        this.empleados.set(empleadosLista);
      }

      // Auto-reset nocturno: corre máximo 1 vez al día por pestaña y solo con sesión activa
      const hoyStr = new Date().toDateString();
      if (this.lastAutoResetDay !== hoyStr && this.supabase.session()) {
        const idsAResetear = empleadosLista
          .filter(emp => {
            if (
              emp.rol !== 'barbero' ||
              emp.estado_asistencia === 'descanso' ||
              !emp.ultima_vez_disponible
            ) {
              return false;
            }
            return new Date(emp.ultima_vez_disponible).toDateString() !== hoyStr;
          })
          .map(emp => emp.id);

        this.lastAutoResetDay = hoyStr;

        if (idsAResetear.length > 0) {
          const { error: resetError } = await this.supabase.client
            .from('empleados')
            .update({ estado_asistencia: 'descanso' })
            .in('id', idsAResetear);

          if (!resetError) {
            this.empleados.update(lista =>
              lista.map(e =>
                idsAResetear.includes(e.id) ? { ...e, estado_asistencia: 'descanso' } : e
              )
            );
          }
        }
      }
    } catch (e) {
      console.error('Error cargando empleados:', e);
    }
  }

  private asegurarCanalVivo() {
    const estado = (this.channel as any)?.state;
    if (!this.channel || (estado !== 'joined' && estado !== 'joining')) {
      this.conectarRealTime();
    }
  }

  private conectarRealTime() {
    if (this.channel) {
      this.supabase.client.removeChannel(this.channel);
      this.channel = null;
    }

    this.channel = this.supabase.client
      .channel(`empleados_channel_${Date.now()}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'empleados' }, () => {
        this.programarRecarga(200);
      })
      .subscribe(status => {
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
          this.reconnectTimer = setTimeout(() => {
            if (navigator.onLine) {
              this.conectarRealTime();
              this.cargarEmpleados();
            }
          }, 3000);
        }
      });
  }

  async subirAvatar(file: File): Promise<string | null> {
    const fileExt = file.name.split('.').pop()?.toLowerCase();
    const fileName = `${Date.now()}_${Math.random().toString(36).substring(2)}.${fileExt}`;

    const { error } = await this.supabase.client.storage.from('avatars').upload(fileName, file, {
      cacheControl: '3600',
      upsert: false,
      contentType: file.type || 'image/jpeg',
    });

    if (error) {
      console.error('Error subiendo imagen:', error);
      return null;
    }
    const { data } = this.supabase.client.storage.from('avatars').getPublicUrl(fileName);
    return data.publicUrl;
  }

  async agregarEmpleado(nuevoEmpleado: Empleado) {
    if (!navigator.onLine) throw new Error('OFFLINE');

    const bsId = await this.supabase.obtenerBarbershopId();
    const { id, ...empleadoParaBD } = nuevoEmpleado;
    const payload = { ...empleadoParaBD, barbershop_id: bsId };

    const { data, error } = await this.supabase.client
      .from('empleados')
      .insert(payload)
      .select()
      .single();

    if (error) {
      console.error('Fallo exacto en Supabase al agregar empleado:', error);
      throw error;
    }

    if (data) {
      this.empleados.update(lista => [...lista, data as Empleado]);
    }
  }

  async actualizarEmpleado(id: number, cambios: Partial<Empleado>) {
    if (!navigator.onLine) throw new Error('OFFLINE');

    const empAnterior = this.empleados().find(e => e.id === id);
    const nombreAnterior = (empAnterior?.nombre || '').trim();
    const nombreNuevo = typeof cambios.nombre === 'string' ? cambios.nombre.trim() : undefined;

    const payload: Partial<Empleado> =
      nombreNuevo !== undefined ? { ...cambios, nombre: nombreNuevo } : cambios;

    const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('TIMEOUT')), 10000));
    const peticion = this.supabase.client.from('empleados').update(payload).eq('id', id);

    const resultado: any = await Promise.race([peticion, timeout]);

    if (resultado?.error) {
      console.error('Error actualizando empleado:', resultado.error);
      await this.cargarEmpleados();
      throw resultado.error;
    }

    // Si cambió el nombre de un barbero, sincroniza automáticamente su historial en turnos
    if (
      empAnterior &&
      empAnterior.rol === 'barbero' &&
      nombreNuevo &&
      nombreAnterior &&
      nombreNuevo !== nombreAnterior
    ) {
      try {
        const bsId =
          (empAnterior as any).barbershop_id || (await this.supabase.obtenerBarbershopId());
        const patronAnterior = nombreAnterior.replace(/[%_]/g, '\\$&');
        const { error: syncError } = await this.supabase.client
          .from('turnos')
          .update({ barbero: nombreNuevo })
          .eq('barbershop_id', bsId)
          .ilike('barbero', patronAnterior);

        if (syncError) {
          console.warn(
            'Nombre actualizado, pero no se pudo sincronizar el historial en turnos:',
            syncError
          );
        }
      } catch (errSync) {
        console.warn('Error sincronizando cambio de nombre en turnos:', errSync);
      }
    }

    const empActualizado = empAnterior ? { ...empAnterior, ...payload } : null;
    if (
      empActualizado &&
      empActualizado.rol === 'barbero' &&
      payload.estado_asistencia === 'disponible' &&
      payload.ultima_vez_disponible
    ) {
      // Registra en el historial local y marca como notificado en este dispositivo para no duplicar toast
      this.registrarLiberacion(empActualizado, payload.ultima_vez_disponible, false);
    }

    this.empleados.update(lista => lista.map(e => (e.id === id ? { ...e, ...payload } : e)));
  }

  async obtenerPortafolio(empleadoId: number) {
    const { data } = await this.supabase.client
      .from('portafolio')
      .select('*, empleados(nombre)')
      .eq('empleado_id', empleadoId)
      .order('id', { ascending: false });
    return data || [];
  }

  async subirFotoPortafolio(file: File): Promise<string | null> {
    const fileExt = file.name.split('.').pop()?.toLowerCase();
    const fileName = `${Date.now()}_${Math.random().toString(36).substring(2)}.${fileExt}`;

    const { error } = await this.supabase.client.storage.from('portafolio').upload(fileName, file, {
      cacheControl: '3600',
      upsert: false,
      contentType: file.type || 'image/jpeg',
    });

    if (error) {
      console.error('Error subiendo multimedia:', error);
      return null;
    }

    const { data } = this.supabase.client.storage.from('portafolio').getPublicUrl(fileName);
    return data.publicUrl;
  }

  async agregarTrabajoPortafolio(trabajo: Omit<TrabajoPortafolio, 'id'>) {
    const bsId = await this.supabase.obtenerBarbershopId();
    const payload = { ...trabajo, barbershop_id: bsId };
    const { data } = await this.supabase.client.from('portafolio').insert(payload).select().single();
    return data;
  }

  async eliminarTrabajoPortafolio(id: number, url: string) {
    await this.supabase.client.from('portafolio').delete().eq('id', id);
    const fileName = url.split('/').pop();
    if (fileName) {
      await this.supabase.client.storage.from('portafolio').remove([fileName]);
    }
  }
}