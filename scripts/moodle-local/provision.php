<?php
define('CLI_SCRIPT', true);
require('/var/www/html/config.php');
require_once($CFG->dirroot . '/course/lib.php');
require_once($CFG->dirroot . '/user/lib.php');
require_once($CFG->libdir . '/enrollib.php');
require_once($CFG->libdir . '/adminlib.php');

// 1. Activar finalización de actividades y servicio oficial Moodle mobile web service
set_config('enablecompletion', 1);
$mobilesetting = new admin_setting_enablemobileservice('enablemobilewebservice', '', '', 0);
$mobilesetting->write_setting(1);

// 2. Permitir que usuarios autenticados vean Preferencias -> Claves de seguridad
$userrole = $DB->get_record('role', ['shortname' => 'user'], '*', MUST_EXIST);
$sysctx = context_system::instance();
assign_capability('moodle/webservice:createtoken', CAP_ALLOW, $userrole->id, $sysctx->id, true);

// 3. Crear curso de demostración si no existe
$course = $DB->get_record('course', ['shortname' => 'INF421-DEMO']);
if (!$course) {
    $coursedata = new stdClass();
    $coursedata->fullname = 'INF-421 Demo Generador H5P';
    $coursedata->shortname = 'INF421-DEMO';
    $coursedata->category = 1;
    $coursedata->format = 'topics';
    $coursedata->enablecompletion = 1;
    $coursedata->visible = 1;
    $course = create_course($coursedata);
}

function ensure_local_user($username, $password, $firstname, $lastname, $email) {
    global $DB;
    $u = $DB->get_record('user', ['username' => $username, 'deleted' => 0]);
    if (!$u) {
        $u = new stdClass();
        $u->username = $username;
        $u->password = $password;
        $u->firstname = $firstname;
        $u->lastname = $lastname;
        $u->email = $email;
        $u->auth = 'manual';
        $u->confirmed = 1;
        $u->mnethostid = 1;
        $u->lang = 'es';
        $u->id = user_create_user($u, true, false);
        $u = $DB->get_record('user', ['id' => $u->id]);
    }
    return $u;
}

// 4. Crear usuario docente y estudiante, matricularlos en el curso
$teacher = ensure_local_user('docente_prueba', 'DocenteH5P17!', 'Docente', 'Prueba', 'docente@example.local');
$student = ensure_local_user('estudiante_prueba', 'EstudianteH5P17!', 'Estudiante', 'Prueba', 'estudiante@example.local');

$manual = enrol_get_plugin('manual');
$enrolinstance = $DB->get_record('enrol', ['courseid' => $course->id, 'enrol' => 'manual'], '*', MUST_EXIST);
$teacherRole = $DB->get_record('role', ['shortname' => 'editingteacher'], '*', MUST_EXIST);
$studentRole = $DB->get_record('role', ['shortname' => 'student'], '*', MUST_EXIST);
$manual->enrol_user($enrolinstance, $teacher->id, $teacherRole->id);
$manual->enrol_user($enrolinstance, $student->id, $studentRole->id);

// 5. Precargar las 36 bibliotecas H5P desde los paquetes semilla (si están presentes en /tmp/h5p_seed)
$seedfiles = glob('/tmp/h5p_seed/*.h5p');
if (!empty($seedfiles)) {
    $admin = get_admin();
    \core\session\manager::set_user($admin);
    $factory = new \core_h5p\factory();
    $fs = get_file_storage();
    foreach ($seedfiles as $pkg) {
        $rec = [
            'contextid' => $sysctx->id,
            'component' => 'core_h5p',
            'filearea' => 'library_sources',
            'itemid' => 0,
            'filepath' => '/',
            'filename' => basename($pkg)
        ];
        if ($old = $fs->get_file($rec['contextid'], $rec['component'], $rec['filearea'], $rec['itemid'], $rec['filepath'], $rec['filename'])) {
            $old->delete();
        }
        $stored = $fs->create_file_from_pathname($rec, $pkg);
        \core_h5p\helper::save_h5p($factory, $stored, new stdClass(), false, true);
        $stored->delete();
    }
}

// 6. Asegurar que docente_prueba tenga su token del servicio oficial Moodle mobile web service generado
\core\session\manager::set_user($teacher);
$service = $DB->get_record('external_services', ['shortname' => 'moodle_mobile_app', 'enabled' => 1], '*', MUST_EXIST);
\core_external\util::generate_token_for_current_user($service);

purge_all_caches();

echo "MOODLE_RELEASE: {$CFG->release}\n";
echo "COURSE_URL: http://127.0.0.1:8088/course/view.php?id={$course->id}\n";
echo "INSTALLED_H5P_LIBS: " . $DB->count_records('h5p_libraries') . "\n";
echo "PROVISION_OK\n";
