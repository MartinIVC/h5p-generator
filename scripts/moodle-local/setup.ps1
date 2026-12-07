$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$MoodleTag = if ($env:MOODLE_TAG) { $env:MOODLE_TAG } else { "v4.5.17" }
$MoodleSrc = Join-Path $ScriptDir "moodle-src"
$SeedDir = Join-Path $ScriptDir ".tmp-seed"
$ComposeFile = Join-Path $ScriptDir "docker-compose.yml"

foreach ($cmd in @("docker", "git", "node")) {
  if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) {
    throw "Se requiere '$cmd' instalado en el PATH."
  }
}

if (-not (Test-Path (Join-Path $MoodleSrc ".git"))) {
  Write-Host "==> Descargando código fuente de Moodle $MoodleTag (shallow clone)..."
  git clone --depth 1 --branch $MoodleTag https://github.com/moodle/moodle.git $MoodleSrc
}

Write-Host "==> Levantando contenedores Docker (PostgreSQL 16 + Moodle PHP 8.3)..."
docker compose -f $ComposeFile up -d

if (-not (Test-Path (Join-Path $MoodleSrc "config.php"))) {
  Write-Host "==> Instalando base de datos de Moodle (tarda ~45 segundos la primera vez)..."
  docker exec h5p-moodle-web bash -c 'chown -R www-data:www-data /var/www/moodledata && su -s /bin/bash www-data -c "php /var/www/html/admin/cli/install.php --non-interactive --agree-license --lang=es --wwwroot=http://127.0.0.1:8088 --dataroot=/var/www/moodledata --dbtype=pgsql --dbhost=db --dbname=moodle --dbuser=moodle --dbpass=moodle_local_pass --fullname=\"Moodle UCM Local 4.5\" --shortname=\"UCM-Local\" --adminuser=admin --adminpass=AdminH5P17! --adminemail=admin@example.local"'
} else {
  Write-Host "==> Moodle ya estaba inicializado (config.php presente); asegurando permisos..."
  docker exec h5p-moodle-web chown -R www-data:www-data /var/www/moodledata
}

Write-Host "==> Instalando/actualizando plugin local_h5pgenerator..."
docker exec h5p-moodle-web su -s /bin/bash www-data -c "php /var/www/html/admin/cli/upgrade.php --non-interactive"

Write-Host "==> Generando paquetes semilla de los 12 formatos para precargar bibliotecas H5P..."
node (Join-Path $ScriptDir "seed-h5p-packages.cjs") $SeedDir
docker exec h5p-moodle-web rm -rf /tmp/h5p_seed
docker cp $SeedDir h5p-moodle-web:/tmp/h5p_seed
docker cp (Join-Path $ScriptDir "provision.php") h5p-moodle-web:/tmp/provision.php
docker exec h5p-moodle-web chmod -R a+rX /tmp/h5p_seed /tmp/provision.php

Write-Host "==> Provisionando curso, docente_prueba, servicio móvil y 36 bibliotecas H5P..."
docker exec h5p-moodle-web su -s /bin/bash www-data -c "php /tmp/provision.php"
docker exec h5p-moodle-web rm -rf /tmp/h5p_seed /tmp/provision.php
Remove-Item -Recurse -Force $SeedDir -ErrorAction SilentlyContinue

Write-Host ""
Write-Host "====================================================================="
Write-Host " Moodle 4.5.17 LTS listo en: http://127.0.0.1:8088"
Write-Host "---------------------------------------------------------------------"
Write-Host " Docente   : docente_prueba / DocenteH5P17!"
Write-Host " Estudiante: estudiante_prueba / EstudianteH5P17!"
Write-Host " Admin     : admin / AdminH5P17!"
Write-Host " Claves    : http://127.0.0.1:8088/user/managetoken.php"
Write-Host "             (Perfil -> Preferencias -> Claves de seguridad)"
Write-Host "---------------------------------------------------------------------"
Write-Host " Para pausar sin perder datos (demo offline):"
Write-Host "   docker compose -f scripts/moodle-local/docker-compose.yml stop"
Write-Host " Para reanudar en 2 segundos el día de la presentación:"
Write-Host "   docker compose -f scripts/moodle-local/docker-compose.yml start"
Write-Host "====================================================================="
