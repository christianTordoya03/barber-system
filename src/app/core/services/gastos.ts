import { effect, inject, Injectable, signal } from '@angular/core';
import { RealtimeChannel } from '@supabase/supabase-js';
import { SupabaseService } from '../supabase/supabase';
import { ToastService } from './toast';
import { Gasto } from '../models/marina';

@Injectable({ providedIn: 'root' })
export class GastosService {
  private supabase = inject(SupabaseService);
  private toast = inject(ToastService);

  gastos = signal<Gasto[]>([]);

  private channel: RealtimeChannel | null = null;
  private reconnectTimer: any = null;
  private debounceTimer: any = null;
  private requestSeq = 0;

  constructor() {
    this.cargarGastos();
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
      this.cargarGastos();
    }, ms);
  }

  private ordenarGastos(lista: Gasto[]): Gasto[] {
    return [...lista].sort((a, b) => {
      if (a.estado === 'anulado' && b.estado !== 'anulado') return 1;
      if (a.estado !== 'anulado' && b.estado === 'anulado') return -1;
      if (a.estado === 'liquidado' && b.estado === 'activo') return 1;
      if (a.estado === 'activo' && b.estado === 'liquidado') return -1;
      return b.id - a.id;
    });
  }

  async cargarGastos() {
    const seq = ++this.requestSeq;
    try {
      const bsId = await this.supabase.obtenerBarbershopId();
      const todos: Gasto[] = [];
      const pageSize = 1000;
      let from = 0;

      while (true) {
        const { data, error } = await this.supabase.client
          .from('gastos')
          .select('*')
          .eq('barbershop_id', bsId)
          .order('id', { ascending: false })
          .range(from, from + pageSize - 1);

        if (error) {
          console.error('Error cargando gastos:', error);
          return;
        }
        if (!data || data.length === 0) break;

        todos.push(...(data as Gasto[]));
        if (data.length < pageSize) break;
        from += pageSize;
        if (from >= 5000) break;
      }

      if (seq === this.requestSeq) {
        this.gastos.set(this.ordenarGastos(todos));
      }
    } catch (e) {
      console.error('Excepción en cargarGastos:', e);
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
      .channel(`gastos_channel_${Date.now()}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'gastos' }, () => {
        this.programarRecarga(200);
      })
      .subscribe(status => {
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
          this.reconnectTimer = setTimeout(() => {
            if (navigator.onLine) {
              this.conectarRealTime();
              this.cargarGastos();
            }
          }, 3000);
        }
      });
  }

  private async ejecutarConTimeout<T>(promesa: PromiseLike<T>): Promise<T> {
    if (!navigator.onLine) throw new Error('OFFLINE');
    const timeout = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('TIMEOUT')), 10000)
    );
    return Promise.race([promesa, timeout]);
  }

  async agregarGasto(nuevoGasto: Gasto) {
    try {
      const bsId = await this.supabase.obtenerBarbershopId();
      const { id, ...bd } = nuevoGasto;
      const payload = { ...bd, barbershop_id: bsId };

      const { data, error } = await this.ejecutarConTimeout(
        this.supabase.client.from('gastos').insert(payload).select().single()
      );

      if (error) throw error;

      if (data) {
        this.gastos.update(lista => this.ordenarGastos([data as Gasto, ...lista]));
        this.toast.show('Gasto registrado con éxito', 'success');
      }
    } catch (error) {
      console.error('Fallo en Supabase al guardar gasto:', error);
      this.toast.show('Error de red al guardar el gasto. No se registró.', 'error');
      throw error;
    }
  }

  async actualizarGasto(id: number, cambios: Partial<Gasto>) {
    try {
      const { error } = await this.ejecutarConTimeout(
        this.supabase.client.from('gastos').update(cambios).eq('id', id)
      );
      if (error) throw error;

      this.gastos.update(lista => this.ordenarGastos(lista.map(g => (g.id === id ? { ...g, ...cambios } : g))));
      this.toast.show('Gasto actualizado correctamente', 'success');
    } catch (error) {
      console.error('Fallo en Supabase al actualizar gasto:', error);
      this.toast.show('Error de red al actualizar. Intenta de nuevo.', 'error');
      throw error;
    }
  }

  async anularGasto(id: number) {
    try {
      const { error } = await this.ejecutarConTimeout(
        this.supabase.client.from('gastos').update({ estado: 'anulado' }).eq('id', id)
      );
      if (error) throw error;

      this.gastos.update(lista =>
        this.ordenarGastos(lista.map(g => (g.id === id ? { ...g, estado: 'anulado' as const } : g)))
      );
      this.toast.show('Gasto anulado', 'success');
    } catch (error) {
      console.error('Fallo en Supabase al anular:', error);
      this.toast.show('Error de red al anular. Intenta de nuevo.', 'error');
      throw error;
    }
  }

  async liquidarGasto(id: number) {
    try {
      const { error } = await this.ejecutarConTimeout(
        this.supabase.client.from('gastos').update({ estado: 'liquidado' }).eq('id', id)
      );
      if (error) throw error;

      this.gastos.update(lista =>
        this.ordenarGastos(lista.map(g => (g.id === id ? { ...g, estado: 'liquidado' as const } : g)))
      );
      this.toast.show('Adelanto marcado como liquidado', 'success');
    } catch (error) {
      console.error('Fallo en Supabase al liquidar:', error);
      this.toast.show('Error de red al liquidar adelanto. No se guardó.', 'error');
      throw error;
    }
  }

  async restaurarGasto(id: number) {
    try {
      const { error } = await this.ejecutarConTimeout(
        this.supabase.client.from('gastos').update({ estado: 'activo' }).eq('id', id)
      );
      if (error) throw error;

      this.gastos.update(lista =>
        this.ordenarGastos(lista.map(g => (g.id === id ? { ...g, estado: 'activo' as const } : g)))
      );
      this.toast.show('Gasto restaurado a estado activo', 'success');
    } catch (error) {
      console.error('Fallo en Supabase al restaurar:', error);
      this.toast.show('Error de red al restaurar. Intenta de nuevo.', 'error');
      throw error;
    }
  }
}