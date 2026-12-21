/* Ganchos entre módulos.
   Los reproductores necesitan «pasar al siguiente» o «reintentar con el servidor» cuando algo termina o
   falla, pero navigation.js y fallback.js dependen a su vez de los reproductores. Para evitar
   dependencias circulares, los reproductores llaman a estos ganchos y main.js los conecta al arrancar:

     hooks.next()                    -> pasa a un vídeo aleatorio (navigation.next)
     hooks.skip()                    -> cuenta un error y pasa al siguiente (navigation.skipOnError)
     hooks.fail(item, mensaje, ms)   -> intenta el plan B y, si no es posible, muestra el mensaje y salta
                                        (fallback.fail)
*/
export const hooks = {
  next() {},
  skip() {},
  fail() { return false },
};
