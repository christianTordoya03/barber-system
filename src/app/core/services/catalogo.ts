import { effect, inject, Injectable, signal } from '@angular/core';
import { RealtimeChannel } from '@supabase/supabase-js';
import { SupabaseService } from '../supabase/supabase';
import { Servicio, Categoria } from '../models/marina';

@Injectable({ providedIn: 'root' })
export class CatalogoService {
  private supabase = inject(SupabaseService);

  servicios = signal<Servicio[]>([]);
  categorias = signal<Categoria[]>([]);

  private channel: RealtimeChannel | null = null;
  private reconnectTimer: any = null;
  private debounceTimer: any = null;
  private requestSeq = 0;

  constructor() {
    this.cargarDatos();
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
      this.cargarDatos();
    }, ms);
  }

  async cargarDatos() {
    const seq = ++this.requestSeq;
    try {
      const bsId = await this.supabase.obtenerBarbershopId();
      const [resServicios, resCategorias] = await Promise.all([
        this.supabase.client.from('servicios').select('*').eq('barbershop_id', bsId).order('id', { ascending: false }),
        this.supabase.client.from('categorias').select('*').eq('barbershop_id', bsId).order('id', { ascending: false }),
      ]);

      if (seq === this.requestSeq) {
        if (!resServicios.error && resServicios.data) this.servicios.set(resServicios.data as Servicio[]);
        if (!resCategorias.error && resCategorias.data) this.categorias.set(resCategorias.data as Categoria[]);
      }
    } catch (e) {
      console.error('Error cargando catálogo:', e);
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
      .channel(`catalogo_channel_${Date.now()}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'servicios' }, () => {
        this.programarRecarga(200);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'categorias' }, () => {
        this.programarRecarga(200);
      })
      .subscribe(status => {
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
          this.reconnectTimer = setTimeout(() => {
            if (navigator.onLine) {
              this.conectarRealTime();
              this.cargarDatos();
            }
          }, 3000);
        }
      });
  }

  async agregarServicio(nuevoServicio: Servicio) {
    if (!navigator.onLine) throw new Error('OFFLINE');
    const bsId = await this.supabase.obtenerBarbershopId();
    const { id, ...bd } = nuevoServicio;
    const payload = { ...bd, barbershop_id: bsId };

    const { data, error } = await this.supabase.client.from('servicios').insert(payload).select().single();
    if (error) {
      console.error('Error en Supabase al agregar servicio:', error);
      throw error;
    }
    if (data) this.servicios.update(lista => [data as Servicio, ...lista]);
  }

  async actualizarServicio(id: number, cambios: Partial<Servicio>) {
    if (!navigator.onLine) throw new Error('OFFLINE');
    const { error } = await this.supabase.client.from('servicios').update(cambios).eq('id', id);
    if (error) {
      console.error('Error en Supabase al actualizar servicio:', error);
      throw error;
    }
    this.servicios.update(l => l.map(s => (s.id === id ? { ...s, ...cambios } : s)));
  }

  async eliminarServicio(id: number) {
    if (!navigator.onLine) throw new Error('OFFLINE');
    const { error } = await this.supabase.client.from('servicios').delete().eq('id', id);
    if (error) {
      console.error('Error en Supabase al eliminar servicio:', error);
      throw error;
    }
    this.servicios.update(l => l.filter(s => s.id !== id));
  }

  async agregarCategoria(nueva: Categoria) {
    if (!navigator.onLine) throw new Error('OFFLINE');
    const bsId = await this.supabase.obtenerBarbershopId();
    const { id, ...bd } = nueva;
    const payload = { ...bd, barbershop_id: bsId };

    const { data, error } = await this.supabase.client.from('categorias').insert(payload).select().single();
    if (error) {
      console.error('Error en Supabase al agregar categoría:', error);
      throw error;
    }
    if (data) this.categorias.update(lista => [data as Categoria, ...lista]);
  }

  async actualizarCategoria(id: number, cambios: Partial<Categoria>) {
    if (!navigator.onLine) throw new Error('OFFLINE');
    const { error } = await this.supabase.client.from('categorias').update(cambios).eq('id', id);
    if (error) {
      console.error('Error en Supabase al actualizar categoría:', error);
      throw error;
    }
    this.categorias.update(l => l.map(c => (c.id === id ? { ...c, ...cambios } : c)));
  }

  async eliminarCategoria(id: number) {
    if (!navigator.onLine) throw new Error('OFFLINE');
    const { error } = await this.supabase.client.from('categorias').delete().eq('id', id);
    if (error) {
      console.error('Error en Supabase al eliminar categoría:', error);
      throw error;
    }
    this.categorias.update(l => l.filter(c => c.id !== id));
  }
}