import { Injectable, signal, inject } from '@angular/core';
import { SupabaseService } from '../supabase/supabase';
import { PerfilCliente } from '../models/marina';

@Injectable({ providedIn: 'root' })
export class PerfilClienteService {
  private supabase = inject(SupabaseService);

  perfilActual = signal<PerfilCliente | null>(null);

  async cargarPerfil() {
    try {
      const { data: { session } } = await this.supabase.client.auth.getSession();
      if (!session?.user?.email) return;

      const email = session.user.email;
      const nombre = session.user.user_metadata?.['nombre'] || 'Socio VIP';

      const { data, error } = await this.supabase.client
        .from('perfil_clientes')
        .select('*')
        .eq('email', email)
        .maybeSingle();

      // Si hubo error de red/RLS, no intentamos crear un duplicado
      if (error) {
        console.error('Error consultando perfil_clientes:', error);
        return;
      }

      if (data) {
        this.perfilActual.set(data as PerfilCliente);
        return;
      }

      const nuevoPerfil = {
        user_id: session.user.id,
        email,
        nombre,
        puntos: 10,
        cortes_totales: 0,
        nivel: 'Classic',
      };

      const { data: createdData, error: insertError } = await this.supabase.client
        .from('perfil_clientes')
        .insert(nuevoPerfil)
        .select()
        .single();

      if (!insertError && createdData) {
        this.perfilActual.set(createdData as PerfilCliente);
      }
    } catch (e) {
      console.error('Excepción en cargarPerfil:', e);
    }
  }
}