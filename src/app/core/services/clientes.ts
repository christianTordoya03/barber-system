import { effect, inject, Injectable, signal } from '@angular/core';
import { RealtimeChannel } from '@supabase/supabase-js';
import { SupabaseService } from '../supabase/supabase';
import { Cliente } from '../models/marina';

@Injectable({ providedIn: 'root' })
export class ClientesService {
  private supabase = inject(SupabaseService);

  clientes = signal<Cliente[]>([]);

  private channel: RealtimeChannel | null = null;
  private reconnectTimer: any = null;
  private debounceTimer: any = null;
  private requestSeq = 0;

  constructor() {
    this.cargarClientes();
    this.conectarRealTime();

    effect(() => {
      if (this.supabase.syncTick() > 0) {
        this.programarRecarga(150);
        this.asegurarCanalVivo();
      }
    });
  }

  private programarRecarga(ms = 250) {
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    this.debounceTimer = setTimeout(() => {
      this.cargarClientes();
    }, ms);
  }

  async cargarClientes() {
    const seq = ++this.requestSeq;
    try {
      const bsId = await this.supabase.obtenerBarbershopId();
      const todos: Cliente[] = [];
      const pageSize = 1000;
      let from = 0;

      while (true) {
        const { data, error } = await this.supabase.client
          .from('clientes')
          .select('*')
          .eq('barbershop_id', bsId)
          .order('id', { ascending: false })
          .range(from, from + pageSize - 1);

        if (error) {
          console.error('Error cargando clientes:', error);
          return;
        }
        if (!data || data.length === 0) break;

        todos.push(...(data as Cliente[]));
        if (data.length < pageSize) break;
        from += pageSize;
        if (from >= 5000) break;
      }

      if (seq === this.requestSeq) {
        this.clientes.set(todos);
      }
    } catch (e) {
      console.error('Excepción en cargarClientes:', e);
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
      .channel(`clientes_channel_${Date.now()}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'clientes' }, () => {
        this.programarRecarga(250);
      })
      .subscribe(status => {
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
          this.reconnectTimer = setTimeout(() => {
            if (navigator.onLine) {
              this.conectarRealTime();
              this.cargarClientes();
            }
          }, 3000);
        }
      });
  }

  async upsertClienteExpress(nombreIngresado: string, whatsapp: string, fechaNacimiento: string) {
    if (!whatsapp || whatsapp.trim() === '') return null;
    if (!navigator.onLine) throw new Error('OFFLINE');

    const bsId = await this.supabase.obtenerBarbershopId();
    const { data: existente } = await this.supabase.client
      .from('clientes')
      .select('*')
      .eq('barbershop_id', bsId)
      .eq('telefono', whatsapp.trim())
      .maybeSingle();

    const fechaLimpia = fechaNacimiento && fechaNacimiento.trim() !== '' ? fechaNacimiento : null;

    if (existente) {
      if (!existente['fecha_nacimiento'] && fechaLimpia) {
        await this.supabase.client
          .from('clientes')
          .update({ fecha_nacimiento: fechaLimpia })
          .eq('id', existente.id);
      }
      return existente;
    }

    const payload: any = {
      nombre: nombreIngresado,
      telefono: whatsapp.trim(),
      barbershop_id: bsId,
      visitas_totales: 0,
      puntos_acumulados: 0,
    };

    if (fechaLimpia) {
      payload.fecha_nacimiento = fechaLimpia;
    }

    const { data: nuevo, error: insertError } = await this.supabase.client
      .from('clientes')
      .insert([payload])
      .select()
      .single();

    if (insertError) throw insertError;
    if (nuevo) this.clientes.update(lista => [nuevo as Cliente, ...lista]);
    return nuevo;
  }

  async agregarCliente(nuevoCliente: Cliente) {
    if (!navigator.onLine) throw new Error('OFFLINE');
    const bsId = await this.supabase.obtenerBarbershopId();
    const payload = { ...nuevoCliente, barbershop_id: bsId };
    const { data, error } = await this.supabase.client
      .from('clientes')
      .insert(payload)
      .select()
      .single();

    if (error) {
      console.error('Error al agregar cliente:', error);
      throw error;
    }

    if (data) {
      this.clientes.update(lista => [data as Cliente, ...lista]);
      return data as Cliente;
    }
    return null;
  }

  async buscarClientePorTelefono(telefono: string): Promise<Cliente | null> {
    if (!telefono || telefono.trim() === '') return null;
    const bsId = await this.supabase.obtenerBarbershopId();

    const { data } = await this.supabase.client
      .from('clientes')
      .select('*')
      .eq('barbershop_id', bsId)
      .eq('telefono', telefono.trim())
      .maybeSingle();

    return data ? (data as Cliente) : null;
  }

  async actualizarCliente(id: number, cambios: Partial<Cliente>) {
    if (!navigator.onLine) throw new Error('OFFLINE');
    const { error } = await this.supabase.client
      .from('clientes')
      .update(cambios)
      .eq('id', id);

    if (error) {
      console.error('Error al actualizar cliente:', error);
      await this.cargarClientes();
      throw error;
    }

    this.clientes.update(lista => lista.map(c => (c.id === id ? { ...c, ...cambios } : c)));
  }

  async registrarVisitaYSumarPuntos(
    clienteId: number,
    puntosActuales: number,
    visitasTotales: number = 0
  ) {
    if (!navigator.onLine) return false;
    const nuevosPuntos = puntosActuales >= 5 ? 0 : puntosActuales + 1;
    const nuevasVisitas = visitasTotales + 1;

    const { error } = await this.supabase.client
      .from('clientes')
      .update({
        puntos_acumulados: nuevosPuntos,
        visitas_totales: nuevasVisitas,
        ultima_visita: new Date().toISOString(),
      })
      .eq('id', clienteId);

    if (!error) {
      this.cargarClientes();
      return true;
    }
    return false;
  }
}