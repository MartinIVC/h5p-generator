# Plugin local de Moodle: `local_h5pgenerator`

Plugin liviano para Moodle 4.0–4.5+ (validado en **Moodle 4.5.17 LTS**) que habilita la publicación directa de actividades `.h5p` en la **unidad/sección elegida de un ramo** desde la aplicación de escritorio **Generador H5P**.

## Características y seguridad

- **Cero tablas nuevas y cero cambios al núcleo de Moodle:** utiliza exclusivamente las APIs oficiales (`add_moduleinfo`, `get_fast_modinfo`, `core_external\external_api`).
- **Mismo token docente:** registra únicamente dos funciones dentro del servicio oficial `MOODLE_OFFICIAL_MOBILE_SERVICE`:
  - `local_h5pgenerator_get_targets`: lista los cursos y unidades/secciones donde el usuario tiene `moodle/course:manageactivities` y `mod/h5pactivity:addinstance`.
  - `local_h5pgenerator_publish_h5p`: valida permisos sobre el curso y el área borrador `.h5p` del propio usuario y crea la actividad `mod_h5pactivity` directamente en la sección elegida.
- **Integración progresiva:** si un Moodle institucional no tiene este plugin instalado, el Generador H5P mantiene automáticamente el envío estándar a **Archivos privados**.

## Instalación en un servidor Moodle 4.x

1. Copiar esta carpeta completa en `<moodle>/local/h5pgenerator`.
2. Ejecutar la actualización estándar de plugins:
   ```bash
   php admin/cli/upgrade.php --non-interactive
   ```
   *(o iniciar sesión como administrador en Moodle para completar la instalación desde Administración del sitio → Notificaciones).*

En el entorno de pruebas local (`scripts/moodle-local/`), este plugin se monta e instala automáticamente al ejecutar `setup.sh` o `setup.ps1`.
