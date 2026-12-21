import { effect, inject, Injectable, signal } from '@angular/core';
import { RealtimeChannel } from '@supabase/supabase-js';
import { SupabaseService } from '../supabase/supabase';
import { Turno } from '../models/marina';

@Injectable({ providedIn: 'root' })
export class TurnosService {
  private supabase = inject(SupabaseService);
  turnos = signal<Turno[]>([]);

  private channel: RealtimeChannel | null = null;
  private reconnectTimer: any = null;
  private debounceTimer: any = null;
  private requestSeq = 0;
  private isMutating = new Set<string>();

  constructor() {
    this.cargarTurnos();
    this.conectarRealTime();

    // Escucha el sincronizador central (online, focus, visibility, token refresh, heartbeat 45s)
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
      this.cargarTurnos();
    }, ms);
  }

  async cargarTurnos() {
    const seq = ++this.requestSeq;
    try {
      const bsId = await this.supabase.obtenerBarbershopId();
      const todos: Turno[] = [];
      const pageSize = 1000;
      let from = 0;

      // Carga paginada segura para no perder filas cuando turnos supere 1,000 registros
      while (true) {
        const { data, error } = await this.supabase.client
          .from('turnos')
          .select('*')
          .eq('barbershop_id', bsId)
          .order('id', { ascending: false })
          .range(from, from + pageSize - 1);

        if (error) {
          console.error('Error cargando turnos:', error);
          return;
        }
        if (!data || data.length === 0) break;

        todos.push(...(data as Turno[]));
        if (data.length < pageSize) break;
        from += pageSize;

        // Límite de seguridad (5,000 registros máx en memoria)
        if (from >= 5000) break;
      }

      // Evita que una respuesta lenta vieja pise una respuesta más reciente
      if (seq === this.requestSeq) {
        this.turnos.set(todos);
      }
    } catch (e) {
      console.error('Excepción en cargarTurnos:', e);
    }
  }

  async obtenerHorasOcupadas(nombreBarbero: string, fechaISO: string): Promise<string[]> {
    const [year, month, day] = fechaISO.split('-');
    const fechaSinCero = `${Number(day)}/${Number(month)}/${year}`;
    const fechaConCero = `${day}/${month}/${year}`;
    const bsId = await this.supabase.obtenerBarbershopId();

    const { data, error } = await this.supabase.client
      .from('turnos')
      .select('fecha')
      .eq('barbershop_id', bsId)
      .ilike('barbero', nombreBarbero.trim())
      .or(`fecha.like.${fechaConCero}%,fecha.like.${fechaSinCero}%`)
      .neq('estado', 'annulled');

    if (error || !data) {
      console.error('Error consultando disponibilidad:', error);
      return [];
    }

    return data
      .map(t => {
        const partes = t.fecha.split(',');
        return partes.length > 1 ? partes[1].trim().substring(0, 5) : '';
      })
      .filter(h => h !== '');
  }

  private esFechaDeHoy(fechaStr: string): boolean {
    const match = (fechaStr || '').match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if (!match) return false;
    const hoy = new Date();
    return (
      Number(match[1]) === hoy.getDate() &&
      Number(match[2]) === hoy.getMonth() + 1 &&
      Number(match[3]) === hoy.getFullYear()
    );
  }

  async agregarTurno(turno: Turno) {
    const hoy = new Date();
    const esTurnoParaHoy = this.esFechaDeHoy(turno.fecha);
    const horaActual = hoy.getHours();
    const minutosActuales = hoy.getMinutes();

    if (esTurnoParaHoy && ((horaActual === 23 && minutosActuales >= 30) || (horaActual >= 0 && horaActual < 6))) {
      throw new Error('FUERA_DE_HORARIO');
    }

    if (!navigator.onLine) throw new Error('OFFLINE');

    const lockKey = `insert_${turno.id}`;
    if (this.isMutating.has(lockKey)) return;
    this.isMutating.add(lockKey);

    try {
      const bsId = await this.supabase.obtenerBarbershopId();
      const turnoParaGuardar = { ...turno, barbershop_id: bsId };

      const timeout = new Promise((_, reject) =>
        setTimeout(() => reject(new Error('TIMEOUT')), 10000)
      );
      const peticion = this.supabase.client
        .from('turnos')
        .insert(turnoParaGuardar)
        .select()
        .single();

      const resultado: any = await Promise.race([peticion, timeout]);

      if (resultado?.error) {
        console.error('Error insertando turno', resultado.error);
        throw resultado.error;
      }

      if (resultado?.data) {
        await this.cargarTurnos();
        return resultado.data;
      }
      return null;
    } finally {
      this.isMutating.delete(lockKey);
    }
  }

  async actualizarTurno(id: number, cambios: Partial<Turno>) {
    if (!navigator.onLine) throw new Error('OFFLINE');

    const lockKey = `update_${id}`;
    if (this.isMutating.has(lockKey)) return;
    this.isMutating.add(lockKey);

    try {
      const timeout = new Promise((_, reject) =>
        setTimeout(() => reject(new Error('TIMEOUT')), 10000)
      );
      const peticion = this.supabase.client.from('turnos').update(cambios).eq('id', id);

      const resultado: any = await Promise.race([peticion, timeout]);

      if (resultado?.error) {
        console.error('Error actualizando turno en Supabase:', resultado.error);
        throw resultado.error;
      }

      await this.cargarTurnos();
    } finally {
      this.isMutating.delete(lockKey);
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
      .channel(`turnos_channel_${Date.now()}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'turnos' }, () => {
        this.programarRecarga(200);
      })
      .subscribe((status) => {
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
          this.reconnectTimer = setTimeout(() => {
            if (navigator.onLine) {
              this.conectarRealTime();
              this.cargarTurnos();
            }
          }, 3000);
        }
      });
  }
}