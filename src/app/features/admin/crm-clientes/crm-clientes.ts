import { Component, inject, signal, computed, effect, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { SupabaseService } from '../../../core/supabase/supabase';
import { ToastService } from '../../../core/services/toast';

@Component({
  selector: 'app-crm-clientes',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './crm-clientes.html',
})
export class CrmClientesComponent implements OnInit {
  public supabase = inject(SupabaseService);
  private toast = inject(ToastService);

  private clientesReqSeq = 0;

  clientes = signal<any[]>([]);
  isLoading = signal<boolean>(true);

  // --- BUSCADOR Y PAGINACIÓN ---
  busqueda = signal<string>('');
  currentPage = signal<number>(1);
  pageSize = 15;

  clientesFiltrados = computed(() => {
    const query = this.busqueda().toLowerCase().trim();
    if (!query) return this.clientes();

    return this.clientes().filter(
      c =>
        (c.nombre || '').toLowerCase().includes(query) ||
        (c.telefono && c.telefono.includes(query))
    );
  });

  totalPages = computed(() => Math.ceil(this.clientesFiltrados().length / this.pageSize) || 1);

  paginatedClientes = computed(() => {
    const startIndex = (this.currentPage() - 1) * this.pageSize;
    return this.clientesFiltrados().slice(startIndex, startIndex + this.pageSize);
  });

  // --- PLANTILLAS DE MENSAJES DINÁMICAS ---
  isConfigMensajesOpen = signal<boolean>(false);
  isSavingConfig = signal<boolean>(false);

  mensajeBienvenidaTemplate = signal<string>(
    `*¡Hola {{nombre}}!* Bienvenido a *EL SERBIO*.\n\nTu tarjeta de fidelización ya está activa: cada 5 cortes, el 6to es *GRATIS*.\n\nPara tu próxima cita, agéndala aquí:\nhttps://sistema.marina305.net/reserva/marina305`
  );

  mensajeRecuperacionTemplate = signal<string>(
    `*¡Hola {{nombre}}!* Te extrañamos por *EL SERBIO*.\n\nHan pasado algunas semanas desde tu último corte y queríamos invitarte a refrescar tu estilo.\n\n¿Te gustaría agendar una cita para estos días?\nPuedes ver nuestros horarios aquí:\nhttps://sistema.marina305.net/reserva/marina305`
  );

  // --- MODO RÁFAGA ---
  isAddModalOpen = signal<boolean>(false);
  isSaving = signal<boolean>(false);
  bulkClientes = signal<{ nombre: string; telefono: string }[]>(this.generarFilasVacias(5));

  // --- MODO COLA DE WHATSAPP ---
  clientesParaBienvenida = computed(() =>
    this.clientes().filter(
      c => (c.visitas_totales === 0 || !c.visitas_totales) && !c.mensaje_bienvenida_enviado
    )
  );

  isColaActiva = signal<boolean>(false);
  colaDeEnvio = signal<any[]>([]);
  colaIndex = signal<number>(0);

  // --- ESTADOS PARA MODALES DE EDICIÓN / ELIMINACIÓN ---
  isEditModalOpen = signal<boolean>(false);
  isEditing = signal<boolean>(false);
  clienteSeleccionado = signal<any>(null);
  editClienteNombre = signal<string>('');
  editClienteTelefono = signal<string>('');
  mostrarToggleIds = signal<number[]>([]);

  isDeleteModalOpen = signal<boolean>(false);
  isDeleting = signal<boolean>(false);

  constructor() {
    effect(() => {
      if (this.supabase.syncTick() > 0) {
        this.cargarClientes(true);
      }
    });
  }

  async ngOnInit() {
    await this.cargarClientes();
    await this.cargarPlantillasMensajes();
  }

  async cargarPlantillasMensajes() {
    try {
      const bsId = await this.supabase.obtenerBarbershopId();
      if (!bsId) return;

      const { data, error } = await this.supabase.client
        .from('configuraciones_mensajes')
        .select('tipo, mensaje')
        .eq('barbershop_id', bsId);

      if (!error && data && data.length > 0) {
        data.forEach(cfg => {
          if (cfg.tipo === 'bienvenida') this.mensajeBienvenidaTemplate.set(cfg.mensaje);
          if (cfg.tipo === 'recuperacion') this.mensajeRecuperacionTemplate.set(cfg.mensaje);
        });
      }
    } catch (error) {
      console.error('Error cargando plantillas de mensajes:', error);
    }
  }

  async guardarPlantillas() {
    if (this.isSavingConfig()) return;
    if (!navigator.onLine) {
      this.toast.show('Sin conexión a internet. No se guardaron las plantillas.', 'error');
      return;
    }

    this.isSavingConfig.set(true);
    try {
      const bsId = await this.supabase.obtenerBarbershopId();
      if (!bsId) return;

      const loteUpsert = [
        { barbershop_id: bsId, tipo: 'bienvenida', mensaje: this.mensajeBienvenidaTemplate() },
        {
          barbershop_id: bsId,
          tipo: 'recuperacion',
          mensaje: this.mensajeRecuperacionTemplate(),
        },
      ];

      const { error } = await this.supabase.client
        .from('configuraciones_mensajes')
        .upsert(loteUpsert, { onConflict: 'barbershop_id,tipo' });

      if (error) throw error;

      this.toast.show('Plantillas de mensajes guardadas con éxito', 'success');
      this.isConfigMensajesOpen.set(false);
    } catch (error) {
      console.error(error);
      this.toast.show('Error al guardar las plantillas', 'error');
    } finally {
      this.isSavingConfig.set(false);
    }
  }

  async cargarClientes(silencioso = false) {
    const seq = ++this.clientesReqSeq;
    if (!silencioso) this.isLoading.set(true);

    try {
      const bsId = await this.supabase.obtenerBarbershopId();
      const todos: any[] = [];
      const pageSize = 1000;
      let from = 0;

      while (true) {
        const { data, error } = await this.supabase.client
          .from('clientes')
          .select('*')
          .eq('barbershop_id', bsId)
          .order('id', { ascending: false })
          .range(from, from + pageSize - 1);

        if (error) throw error;
        if (!data || data.length === 0) break;

        todos.push(...data);
        if (data.length < pageSize) break;
        from += pageSize;
        if (from >= 5000) break;
      }

      if (seq === this.clientesReqSeq) {
        const clientesOrdenados = todos.sort((a, b) => {
          const getRelevancia = (c: any) => {
            if (c.ultima_visita) return new Date(c.ultima_visita).getTime();
            if (c.created_at) return new Date(c.created_at).getTime();
            return c.id;
          };
          const tiempoA = getRelevancia(a);
          const tiempoB = getRelevancia(b);
          if (tiempoA === tiempoB) return b.id - a.id;
          return tiempoB - tiempoA;
        });
        this.clientes.set(clientesOrdenados);
      }
    } catch (error) {
      console.error('Error al cargar clientes:', error);
    } finally {
      if (!silencioso) this.isLoading.set(false);
    }
  }

  onBusquedaChange(termino: string) {
    this.busqueda.set(termino);
    this.currentPage.set(1);
  }

  nextPage() {
    if (this.currentPage() < this.totalPages()) this.currentPage.update(p => p + 1);
  }

  prevPage() {
    if (this.currentPage() > 1) this.currentPage.update(p => p - 1);
  }

  // --- INGRESO RÁFAGA (BULK) ---
  generarFilasVacias(cantidad: number) {
    return Array(cantidad)
      .fill(null)
      .map(() => ({ nombre: '', telefono: '' }));
  }

  abrirModalBulk() {
    this.bulkClientes.set(this.generarFilasVacias(5));
    this.isAddModalOpen.set(true);
  }

  cerrarModalBulk() {
    this.isAddModalOpen.set(false);
  }

  onBulkChange(index: number, campo: 'nombre' | 'telefono', valor: string) {
    const actuales = [...this.bulkClientes()];

    if (campo === 'telefono') {
      actuales[index][campo] = valor.replace(/[^0-9]/g, '').slice(0, 9);
    } else {
      actuales[index][campo] = valor;
    }

    if (index === actuales.length - 1 && actuales[index].nombre.trim().length > 0) {
      actuales.push({ nombre: '', telefono: '' });
    }

    this.bulkClientes.set(actuales);
  }

  async guardarClientesBulk() {
    if (this.isSaving()) return;
    if (!navigator.onLine) {
      this.toast.show('Sin conexión a internet. No se guardó el lote.', 'error');
      return;
    }

    const validos = this.bulkClientes().filter(c => c.nombre.trim().length >= 2);

    if (validos.length === 0) {
      this.toast.show('Escribe al menos el nombre de un cliente', 'warning');
      return;
    }

    const telefonosExistentes = new Set(
      this.clientes()
        .map(c => c.telefono?.trim())
        .filter((t): t is string => !!t)
    );
    const duplicadosDetectados: string[] = [];
    const filtradosParaGuardar = [];

    for (const cliente of validos) {
      const telTrim = cliente.telefono?.trim();
      if (telTrim && telefonosExistentes.has(telTrim)) {
        duplicadosDetectados.push(cliente.nombre);
      } else {
        if (telTrim) telefonosExistentes.add(telTrim);
        filtradosParaGuardar.push(cliente);
      }
    }

    if (filtradosParaGuardar.length === 0) {
      this.toast.show('Todos los números ingresados ya existen en la base de datos', 'warning');
      return;
    }

    if (duplicadosDetectados.length > 0) {
      this.toast.show(`Omitidos por duplicado: ${duplicadosDetectados.join(', ')}`, 'warning');
    }

    this.isSaving.set(true);

    try {
      const bsId = await this.supabase.obtenerBarbershopId();
      const nuevos = filtradosParaGuardar.map(c => ({
        nombre: c.nombre.trim(),
        telefono: c.telefono.trim() || null,
        barbershop_id: bsId,
        visitas_totales: 0,
        puntos_acumulados: 0,
        mensaje_bienvenida_enviado: false,
      }));

      const { data, error } = await this.supabase.client
        .from('clientes')
        .insert(nuevos)
        .select();

      if (error) throw error;

      if (data) {
        this.clientes.update(c => [...data.reverse(), ...c]);
        this.toast.show(`¡Éxito! Se registraron ${data.length} nuevos clientes`, 'success');
        this.cerrarModalBulk();
        this.currentPage.set(1);
        this.busqueda.set('');
      }
    } catch (error: any) {
      console.error(error);
      this.toast.show('Hubo un error inesperado al guardar el lote', 'error');
    } finally {
      this.isSaving.set(false);
    }
  }

  // --- COLA DE MENSAJES WHATSAPP ---
  iniciarCola() {
    const pendientes = this.clientesParaBienvenida();
    if (pendientes.length === 0) return;

    this.colaDeEnvio.set([...pendientes]);
    this.colaIndex.set(0);
    this.isColaActiva.set(true);
  }

  cerrarCola() {
    this.isColaActiva.set(false);
    this.colaDeEnvio.set([]);
  }

  async enviarSiguienteEnCola() {
    const cliente = this.colaDeEnvio()[this.colaIndex()];
    if (!cliente) {
      this.cerrarCola();
      return;
    }

    if (cliente.telefono) {
      const mensajeFormateado = this.mensajeBienvenidaTemplate().replace(
        /{{nombre}}/g,
        cliente.nombre
      );
      window.open(
        `https://wa.me/${this.limpiarNumero(cliente.telefono)}?text=${encodeURIComponent(mensajeFormateado)}`,
        '_blank'
      );
      await this.marcarMensajeEnviado(cliente.id, true, true);
    } else {
      this.toast.show(`Omitiendo a ${cliente.nombre} (No tiene celular)`, 'warning');
    }

    if (this.colaIndex() + 1 >= this.colaDeEnvio().length) {
      setTimeout(() => {
        this.toast.show('¡Cola de mensajes finalizada!', 'success');
        this.cerrarCola();
      }, 500);
    } else {
      this.colaIndex.update(i => i + 1);
    }
  }

  onEditTelefonoChange(valor: string) {
    const soloNumeros = valor.replace(/[^0-9]/g, '').slice(0, 9);
    this.editClienteTelefono.set(soloNumeros);
  }

  abrirModalEditar(cliente: any) {
    this.clienteSeleccionado.set(cliente);
    this.editClienteNombre.set(cliente.nombre);
    this.editClienteTelefono.set(cliente.telefono || '');
    this.isEditModalOpen.set(true);
  }

  cerrarModalEditar() {
    this.isEditModalOpen.set(false);
    this.clienteSeleccionado.set(null);
  }

  async guardarEdicion() {
    if (this.isEditing()) return;
    const cliente = this.clienteSeleccionado();
    if (!cliente) return;

    const nombre = this.editClienteNombre().trim();
    const telefono = this.editClienteTelefono().trim();
    if (nombre.length < 2) {
      return this.toast.show('El nombre debe tener al menos 2 letras', 'warning');
    }
    if (!navigator.onLine) {
      return this.toast.show('Sin conexión a internet. No se guardaron los cambios.', 'error');
    }

    this.isEditing.set(true);
    try {
      const updates = { nombre, telefono: telefono || null };
      const { error } = await this.supabase.client
        .from('clientes')
        .update(updates)
        .eq('id', cliente.id);
      if (error) throw error;

      this.clientes.update(c =>
        c.map(item => (item.id === cliente.id ? { ...item, ...updates } : item))
      );
      this.toast.show('Cliente actualizado', 'success');
      this.cerrarModalEditar();
    } catch (error: any) {
      if (error?.code === '23505') {
        this.toast.show('Ese celular ya pertenece a otro cliente', 'error');
      } else {
        this.toast.show('Error al actualizar el cliente', 'error');
      }
    } finally {
      this.isEditing.set(false);
    }
  }

  abrirModalEliminar(cliente: any) {
    this.clienteSeleccionado.set(cliente);
    this.isDeleteModalOpen.set(true);
  }

  cerrarModalEliminar() {
    this.isDeleteModalOpen.set(false);
    this.clienteSeleccionado.set(null);
  }

  async confirmarEliminar() {
    if (this.isDeleting()) return;
    const cliente = this.clienteSeleccionado();
    if (!cliente) return;

    if (!navigator.onLine) {
      this.toast.show('Sin conexión a internet. No se eliminó el cliente.', 'error');
      return;
    }

    this.isDeleting.set(true);
    try {
      const { error } = await this.supabase.client.from('clientes').delete().eq('id', cliente.id);
      if (error) throw error;

      this.clientes.update(c => c.filter(item => item.id !== cliente.id));
      this.toast.show('Cliente eliminado', 'success');
      this.cerrarModalEliminar();
      if (this.paginatedClientes().length === 0 && this.currentPage() > 1) this.prevPage();
    } catch (error) {
      this.toast.show('Error al eliminar, asegúrate que no tenga cobros asociados', 'error');
    } finally {
      this.isDeleting.set(false);
    }
  }

  obtenerEstado(cliente: any): 'NUEVO' | 'INACTIVO' | 'ACTIVO' {
    const visitas = cliente.visitas_totales || 0;
    if (visitas === 0) return 'NUEVO';
    if (cliente.ultima_visita) {
      const diffDias =
        (new Date().getTime() - new Date(cliente.ultima_visita).getTime()) / (1000 * 3600 * 24);
      return diffDias > 28 ? 'INACTIVO' : 'ACTIVO';
    }
    return 'ACTIVO';
  }

  formatearFechaLiteral(fechaIso: string): string {
    if (!fechaIso) return 'Sin registro';
    const meses = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
    const fecha = new Date(fechaIso);
    if (isNaN(fecha.getTime())) return 'Sin registro';
    return `${fecha.getDate()} ${meses[fecha.getMonth()]}. ${fecha.getFullYear()}`;
  }

  abrirWhatsAppBienvenida(clienteId: number, telefono: string, nombre: string) {
    if (!telefono) return;
    this.mostrarToggleIds.update(ids => [...new Set([...ids, clienteId])]);
    const mensajeFormateado = this.mensajeBienvenidaTemplate().replace(/{{nombre}}/g, nombre);
    window.open(
      `https://wa.me/${this.limpiarNumero(telefono)}?text=${encodeURIComponent(mensajeFormateado)}`,
      '_blank'
    );
  }

  abrirWhatsAppRecuperacion(clienteId: number, telefono: string, nombre: string) {
    if (!telefono) return;
    const mensajeFormateado = this.mensajeRecuperacionTemplate().replace(/{{nombre}}/g, nombre);
    window.open(
      `https://wa.me/${this.limpiarNumero(telefono)}?text=${encodeURIComponent(mensajeFormateado)}`,
      '_blank'
    );
  }

  async marcarMensajeEnviado(clienteId: any, enviado: boolean, silent = false) {
    this.mostrarToggleIds.update(ids => ids.filter(id => id !== clienteId));
    this.clientes.update(c =>
      c.map(item => (item.id === clienteId ? { ...item, mensaje_bienvenida_enviado: enviado } : item))
    );
    try {
      if (!navigator.onLine) throw new Error('OFFLINE');
      const { error } = await this.supabase.client
        .from('clientes')
        .update({ mensaje_bienvenida_enviado: enviado })
        .eq('id', clienteId);
      if (error) throw error;
      if (enviado && !silent) this.toast.show('Marcado como enviado', 'success');
    } catch (error) {
      this.clientes.update(c =>
        c.map(item =>
          item.id === clienteId ? { ...item, mensaje_bienvenida_enviado: !enviado } : item
        )
      );
      if (!silent) this.toast.show('Error al guardar el estado', 'error');
    }
  }

  private limpiarNumero(telefono: string): string {
    const num = telefono.replace(/[^0-9]/g, '');
    return num.length === 9 ? `51${num}` : num;
  }
}