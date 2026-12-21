import { effect, inject, Injectable, signal } from '@angular/core';
import { RealtimeChannel } from '@supabase/supabase-js';
import { SupabaseService } from '../supabase/supabase';
import { Empleado, TrabajoPortafolio } from '../models/marina';

@Injectable({ providedIn: 'root' })
export class StaffService {
  private supabase = inject(SupabaseService);
  empleados = signal<Empleado[]>([]);

  private channel: RealtimeChannel | null = null;
  private reconnectTimer: any = null;
  private debounceTimer: any = null;
  private requestSeq = 0;
  private lastAutoResetDay = '';

  constructor() {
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
        this.empleados.set(empleadosLista);
      }

      // Auto-reset nocturno: corre máximo 1 vez al día por pestaña y solo con sesión activa
      const hoyStr = new Date().toDateString();
      if (this.lastAutoResetDay !== hoyStr && this.supabase.session()) {
        const idsAResetear = empleadosLista
          .filter(emp => {
            if (emp.rol !== 'barbero' || emp.estado_asistencia === 'descanso' || !emp.ultima_vez_disponible) {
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
              lista.map(e => (idsAResetear.includes(e.id) ? { ...e, estado_asistencia: 'descanso' } : e))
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

    const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('TIMEOUT')), 10000));
    const peticion = this.supabase.client.from('empleados').update(cambios).eq('id', id);

    const resultado: any = await Promise.race([peticion, timeout]);

    if (resultado?.error) {
      console.error('Error actualizando empleado:', resultado.error);
      await this.cargarEmpleados();
      throw resultado.error;
    }

    this.empleados.update(lista => lista.map(e => (e.id === id ? { ...e, ...cambios } : e)));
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