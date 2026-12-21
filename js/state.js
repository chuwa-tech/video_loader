/* Estado compartido de la aplicación.
   Es un objeto (y no variables sueltas) porque un módulo no puede reasignar lo que importa de otro:
   todos modifican sus propiedades (state.cur = …). */
export const state = {
  pool: [],     // todos los elementos reproducibles tras build()
  bag: [],      // «bolsa» barajada de la que se extrae sin repetir
  hist: [],     // historial (máx. 60) para «Anterior»
  pos: -1,      // posición actual dentro de hist
  cur: null,    // elemento en reproducción. Las operaciones asíncronas comprueban state.cur !== item
  errs: 0,      // errores consecutivos (se reinicia al reproducir con éxito)
  locals: [],   // archivos locales añadidos (URLs blob:)
};
