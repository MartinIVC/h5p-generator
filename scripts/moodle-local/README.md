# Moodle 4.5.17 LTS local para pruebas y demostraciones

Este entorno reproducible levanta una instancia local de **Moodle 4.5.17 LTS** (misma rama LTS que UCM Virtual) con PostgreSQL 16, el servicio oficial **Moodle mobile web service** activado, el enlace **Preferencias → Claves de seguridad** habilitado, el mini-plugin **`local_h5pgenerator`** preinstalado (publicación directa en **Ramo → Unidad**) y las **36 bibliotecas H5P** de los 12 formatos precargadas.

## Requisitos previos

- **Docker** (Docker Engine en Linux o Docker Desktop en Windows/macOS)
- **Git** y **Node.js** (con dependencias de `backend/` instaladas mediante `cd backend && npm ci`)

## 1. Preparación inicial (una sola vez, con internet)

Desde la raíz del repositorio:

- **Linux / macOS / WSL2:**
  ```bash
  bash scripts/moodle-local/setup.sh
  ```
- **Windows (PowerShell):**
  ```powershell
  powershell -ExecutionPolicy Bypass -File scripts/moodle-local/setup.ps1
  ```

El script clona Moodle `v4.5.17` en `scripts/moodle-local/moodle-src/` (ignorado por Git), inicializa la base de datos, crea el curso **INF-421 Demo Generador H5P**, matricula a `docente_prueba` y `estudiante_prueba`, precarga las 36 bibliotecas H5P y genera el token del docente.

## 2. Cómo obtener el token del docente en Moodle

1. Abre http://127.0.0.1:8088 e inicia sesión como `docente_prueba` / `DocenteH5P17!`.
2. Haz clic en el avatar **DP** (esquina superior derecha) → **Preferencias** → **Cuenta de usuario** → **Claves de seguridad** (URL directa: http://127.0.0.1:8088/user/managetoken.php).
3. Copia la clave de la fila **Moodle mobile web service**.
4. En el Generador H5P abre **Configuración → Conexión con Moodle (LMS)**, ingresa `http://127.0.0.1:8088` y pega el token.

## 3. Uso sin internet el día de la presentación

- **El día antes (tras verificar que la subida funciona):** detén los contenedores **sin** borrar volúmenes:
  ```bash
  docker compose -f scripts/moodle-local/docker-compose.yml stop
  ```
- **En la sala de presentación (arranca en ~2–3 segundos, 100 % offline):**
  ```bash
  docker compose -f scripts/moodle-local/docker-compose.yml start
  ```
  El curso, los usuarios, las 36 bibliotecas H5P y el token guardado en Generador H5P se conservan intactos.

## 4. Limpieza completa al terminar

```bash
docker compose -f scripts/moodle-local/docker-compose.yml down -v
rm -rf scripts/moodle-local/moodle-src
```
