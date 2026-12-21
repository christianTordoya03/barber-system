import { effect, Injectable } from '@angular/core';
import { BehaviorSubject } from 'rxjs';
import { RealtimeChannel } from '@supabase/supabase-js';
import { SupabaseService } from '../supabase/supabase';

export interface Producto {
  id?: string;
  barbershop_id: string;
  nombre: string;
  stock: number;
  costo_unitario: number;
  precio_venta: number;
  activo?: boolean;
}

@Injectable({
  providedIn: 'root',
})
export class InventarioService {
  private productosSubject = new BehaviorSubject<Producto[]>([]);
  public productos$ = this.productosSubject.asObservable();

  private realtimeChannel: RealtimeChannel | null = null;
  private activeBarbershopId: string | null = null;
  private reconnectTimer: any = null;
  private debounceTimer: any = null;
  private requestSeq = 0;

  constructor(private supabase: SupabaseService) {
    effect(() => {
      if (this.supabase.syncTick() > 0 && this.activeBarbershopId) {
        const bsId = this.activeBarbershopId;
        this.programarRecarga(bsId, 150);
        this.asegurarCanalVivo(bsId);
      }
    });
  }

  private programarRecarga(barbershopId: string, ms = 200) {
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    this.debounceTimer = setTimeout(() => {
      this.cargarProductos(barbershopId).catch(() => {});
    }, ms);
  }

  private async ejecutarConTimeout<T>(promesa: PromiseLike<T>): Promise<T> {
    if (!navigator.onLine) throw new Error('OFFLINE');
    const timeout = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('TIMEOUT')), 10000)
    );
    return Promise.race([promesa, timeout]);
  }

  async cargarProductos(barbershopId: string) {
    this.activeBarbershopId = barbershopId;
    const seq = ++this.requestSeq;

    const { data, error } = await this.supabase.client
      .from('productos')
      .select('*')
      .eq('barbershop_id', barbershopId)
      .eq('activo', true)
      .order('nombre', { ascending: true });

    if (error) {
      console.error('Error al cargar inventario:', error);
      throw error;
    }

    if (seq === this.requestSeq) {
      this.productosSubject.next(data || []);
    }
  }

  private asegurarCanalVivo(barbershopId: string) {
    const estado = (this.realtimeChannel as any)?.state;
    if (!this.realtimeChannel || (estado !== 'joined' && estado !== 'joining')) {
      this.escucharCambiosInventario(barbershopId);
    }
  }

  escucharCambiosInventario(barbershopId: string) {
    this.activeBarbershopId = barbershopId;

    if (this.realtimeChannel) {
      this.supabase.client.removeChannel(this.realtimeChannel);
      this.realtimeChannel = null;
    }

    this.realtimeChannel = this.supabase.client
      .channel(`inventario_channel_${Date.now()}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'productos',
          filter: `barbershop_id=eq.${barbershopId}`,
        },
        () => {
          this.programarRecarga(barbershopId, 200);
        }
      )
      .subscribe(status => {
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
          this.reconnectTimer = setTimeout(() => {
            if (navigator.onLine && this.activeBarbershopId) {
              this.escucharCambiosInventario(this.activeBarbershopId);
              this.cargarProductos(this.activeBarbershopId).catch(() => {});
            }
          }, 3000);
        }
      });
  }

  detenerCambiosInventario() {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    if (this.realtimeChannel) {
      this.supabase.client.removeChannel(this.realtimeChannel);
      this.realtimeChannel = null;
    }
    this.activeBarbershopId = null;
  }

  async crearProducto(producto: Producto) {
    const { error } = await this.ejecutarConTimeout(
      this.supabase.client.from('productos').insert(producto)
    );
    if (error) throw error;
  }

  async actualizarProducto(id: string, cambios: Partial<Producto>) {
    const { error } = await this.ejecutarConTimeout(
      this.supabase.client.from('productos').update(cambios).eq('id', id)
    );
    if (error) throw error;
  }

  async venderProducto(
    barbershopId: string,
    productoId: string,
    empleadoId: number,
    cantidad: number,
    porcentajeComision: number,
    metodoPago: string
  ) {
    const { data, error } = await this.ejecutarConTimeout(
      this.supabase.client.rpc('realizar_venta_producto', {
        p_barbershop_id: barbershopId,
        p_producto_id: productoId,
        p_empleado_id: empleadoId,
        p_cantidad: cantidad,
        p_porcentaje_comision: porcentajeComision,
        p_metodo_pago: metodoPago,
      })
    );

    if (error) throw error;
    return data;
  }

  async editarVentaProducto(
    ventaId: string,
    nuevaCantidad: number,
    nuevoEmpleadoId: number,
    nuevoPorcentaje: number,
    nuevoMetodo: string
  ) {
    const { data, error } = await this.ejecutarConTimeout(
      this.supabase.client.rpc('editar_venta_producto', {
        p_venta_id: ventaId,
        p_nueva_cantidad: nuevaCantidad,
        p_nuevo_empleado_id: nuevoEmpleadoId,
        p_nuevo_porcentaje: nuevoPorcentaje,
        p_nuevo_metodo_pago: nuevoMetodo,
      })
    );

    if (error) throw error;
    return data;
  }
}