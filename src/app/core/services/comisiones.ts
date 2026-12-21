import { effect, inject, Injectable, signal } from '@angular/core';
import { RealtimeChannel } from '@supabase/supabase-js';
import { SupabaseService } from '../supabase/supabase';
import { Comision } from '../models/marina';

@Injectable({ providedIn: 'root' })
export class ComisionesService {
  private supabase = inject(SupabaseService);
  comisiones = signal<Comision[]>([]);

  private channel: RealtimeChannel | null = null;
  private reconnectTimer: any = null;
  private debounceTimer: any = null;
  private requestSeq = 0;

  constructor() {
    this.cargarTodas();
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
      this.cargarTodas();
    }, ms);
  }

  async cargarTodas() {
    const seq = ++this.requestSeq;
    try {
      const bsId = await this.supabase.obtenerBarbershopId();
      const todas: Comision[] = [];
      const pageSize = 1000;
      let from = 0;

      while (true) {
        const { data, error } = await this.supabase.client
          .from('comisiones')
          .select('*, empleados(nombre)')
          .eq('barbershop_id', bsId)
          .order('id', { ascending: false })
          .range(from, from + pageSize - 1);

        if (error) {
          console.error('Error cargando comisiones:', error);
          return;
        }
        if (!data || data.length === 0) break;

        todas.push(...(data as Comision[]));
        if (data.length < pageSize) break;
        from += pageSize;
        if (from >= 5000) break;
      }

      if (seq === this.requestSeq) {
        const lista = todas.sort((a, b) => {
          if (a.estado === 'anulado' && b.estado !== 'anulado') return 1;
          if (a.estado !== 'anulado' && b.estado === 'anulado') return -1;
          return b.id - a.id;
        });
        this.comisiones.set(lista);
      }
    } catch (e) {
      console.error('Excepción en cargarTodas (comisiones):', e);
    }
  }

  async agregarComision(comision: Omit<Comision, 'id' | 'created_at'>) {
    if (!navigator.onLine) return null;
    try {
      const bsId = await this.supabase.obtenerBarbershopId();
      const payload = {
        empleado_id: Number(comision.empleado_id),
        tipo: comision.tipo,
        monto: Number(comision.monto),
        descripcion: comision.descripcion || null,
        fecha: comision.fecha,
        estado: 'activo',
        barbershop_id: bsId,
      };

      const { data, error } = await this.supabase.client
        .from('comisiones')
        .insert(payload)
        .select()
        .single();

      if (!error) {
        await this.cargarTodas();
        return data || true;
      }
      console.error('Error Supabase al insertar comisión:', error);
      return null;
    } catch (e) {
      console.error('Error de red al insertar comisión:', e);
      return null;
    }
  }

  async actualizarComision(id: number, cambios: Partial<Comision>) {
    if (!navigator.onLine) return false;
    const { error } = await this.supabase.client.from('comisiones').update(cambios).eq('id', id);
    if (!error) await this.cargarTodas();
    return !error;
  }

  async anularComision(id: number) {
    if (!navigator.onLine) return false;
    const { error } = await this.supabase.client
      .from('comisiones')
      .update({ estado: 'anulado' })
      .eq('id', id);
    if (!error) await this.cargarTodas();
    return !error;
  }

  async restaurarComision(id: number) {
    if (!navigator.onLine) return false;
    const { error } = await this.supabase.client
      .from('comisiones')
      .update({ estado: 'activo' })
      .eq('id', id);
    if (!error) await this.cargarTodas();
    return !error;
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
      .channel(`comisiones_channel_${Date.now()}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'comisiones' }, () => {
        this.programarRecarga(200);
      })
      .subscribe(status => {
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
          this.reconnectTimer = setTimeout(() => {
            if (navigator.onLine) {
              this.conectarRealTime();
              this.cargarTodas();
            }
          }, 3000);
        }
      });
  }
}