#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MOODLE_TAG="${MOODLE_TAG:-v4.5.17}"
MOODLE_SRC="${SCRIPT_DIR}/moodle-src"
SEED_DIR="${SCRIPT_DIR}/.tmp-seed"

for cmd in docker git node; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "Error: se requiere '$cmd' instalado en el PATH." >&2
    exit 1
  fi
done

if [ ! -d "${MOODLE_SRC}/.git" ]; then
  echo "==> Descargando código fuente de Moodle ${MOODLE_TAG} (shallow clone)..."
  git clone --depth 1 --branch "${MOODLE_TAG}" https://github.com/moodle/moodle.git "${MOODLE_SRC}"
fi

echo "==> Levantando contenedores Docker (PostgreSQL 16 + Moodle PHP 8.3)..."
docker compose -f "${SCRIPT_DIR}/docker-compose.yml" up -d

if [ ! -f "${MOODLE_SRC}/config.php" ]; then
  echo "==> Instalando base de datos de Moodle (tarda ~45 segundos la primera vez)..."
  docker exec h5p-moodle-web bash -c '
    chown -R www-data:www-data /var/www/moodledata &&
    su -s /bin/bash www-data -c "php /var/www/html/admin/cli/install.php \
      --non-interactive --agree-license --lang=es \
      --wwwroot=http://127.0.0.1:8088 --dataroot=/var/www/moodledata \
      --dbtype=pgsql --dbhost=db --dbname=moodle --dbuser=moodle --dbpass=moodle_local_pass \
      --fullname=\"Moodle UCM Local 4.5\" --shortname=\"UCM-Local\" \
      --adminuser=admin --adminpass=AdminH5P17! --adminemail=admin@example.local"
  '
else
  echo "==> Moodle ya estaba inicializado (config.php presente); asegurando permisos..."
  docker exec h5p-moodle-web chown -R www-data:www-data /var/www/moodledata
fi

echo "==> Instalando/actualizando plugin local_h5pgenerator..."
docker exec h5p-moodle-web su -s /bin/bash www-data -c 'php /var/www/html/admin/cli/upgrade.php --non-interactive'

echo "==> Generando paquetes semilla de los 12 formatos para precargar bibliotecas H5P..."
node "${SCRIPT_DIR}/seed-h5p-packages.cjs" "${SEED_DIR}"
docker exec h5p-moodle-web rm -rf /tmp/h5p_seed
docker cp "${SEED_DIR}" h5p-moodle-web:/tmp/h5p_seed
docker cp "${SCRIPT_DIR}/provision.php" h5p-moodle-web:/tmp/provision.php
docker exec h5p-moodle-web chmod -R a+rX /tmp/h5p_seed /tmp/provision.php

echo "==> Provisionando curso, docente_prueba, servicio móvil y 36 bibliotecas H5P..."
docker exec h5p-moodle-web su -s /bin/bash www-data -c 'php /tmp/provision.php'
docker exec h5p-moodle-web rm -rf /tmp/h5p_seed /tmp/provision.php
rm -rf "${SEED_DIR}"

echo ""
echo "====================================================================="
echo " Moodle 4.5.17 LTS listo en: http://127.0.0.1:8088"
echo "---------------------------------------------------------------------"
echo " Docente   : docente_prueba / DocenteH5P17!"
echo " Estudiante: estudiante_prueba / EstudianteH5P17!"
echo " Admin     : admin / AdminH5P17!"
echo " Claves    : http://127.0.0.1:8088/user/managetoken.php"
echo "             (Perfil -> Preferencias -> Claves de seguridad)"
echo "---------------------------------------------------------------------"
echo " Para pausar sin perder datos (demo offline):"
echo "   docker compose -f scripts/moodle-local/docker-compose.yml stop"
echo " Para reanudar en 2 segundos el día de la presentación:"
echo "   docker compose -f scripts/moodle-local/docker-compose.yml start"
echo "====================================================================="
