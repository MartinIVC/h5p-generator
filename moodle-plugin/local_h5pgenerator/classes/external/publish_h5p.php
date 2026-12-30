<?php
// This file is part of Moodle - http://moodle.org/
//
// Moodle is free software: you can redistribute it and/or modify
// it under the terms of the GNU General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.

namespace local_h5pgenerator\external;

defined('MOODLE_INTERNAL') || die();

require_once($CFG->dirroot . '/course/lib.php');
require_once($CFG->dirroot . '/course/modlib.php');
require_once($CFG->libdir . '/filelib.php');

use context_course;
use context_user;
use core_external\external_api;
use core_external\external_function_parameters;
use core_external\external_single_structure;
use core_external\external_value;
use invalid_parameter_exception;
use mod_h5pactivity\local\manager;
use moodle_exception;
use moodle_url;
use stdClass;

/**
 * Crea una actividad mod_h5pactivity en una unidad/sección específica del curso desde un borrador .h5p.
 */
class publish_h5p extends external_api {

    public static function execute_parameters(): external_function_parameters {
        return new external_function_parameters([
            'courseid'    => new external_value(PARAM_INT, 'ID del curso destino'),
            'sectionnum'  => new external_value(PARAM_INT, 'Número de unidad/sección destino'),
            'name'        => new external_value(PARAM_TEXT, 'Título visible de la actividad H5P'),
            'draftitemid' => new external_value(PARAM_INT, 'ID de área borrador retornado por /webservice/upload.php'),
            'visible'     => new external_value(PARAM_BOOL, 'Visible para estudiantes al publicar', VALUE_DEFAULT, true),
            'intro'       => new external_value(PARAM_TEXT, 'Descripción breve opcional', VALUE_DEFAULT, ''),
        ]);
    }

    public static function execute(
        int $courseid,
        int $sectionnum,
        string $name,
        int $draftitemid,
        bool $visible = true,
        string $intro = ''
    ): array {
        global $DB, $USER;

        $params = self::validate_parameters(self::execute_parameters(), [
            'courseid'    => $courseid,
            'sectionnum'  => $sectionnum,
            'name'        => $name,
            'draftitemid' => $draftitemid,
            'visible'     => $visible,
            'intro'       => $intro,
        ]);

        if (isguestuser($USER)) {
            throw new invalid_parameter_exception('Guest users cannot publish H5P activities');
        }

        $cleanname = trim((string)$params['name']);
        if ($cleanname === '') {
            throw new invalid_parameter_exception('Activity name cannot be empty');
        }
        $cleanname = \core_text::substr($cleanname, 0, 255);

        $course = get_course($params['courseid']);
        $coursectx = context_course::instance($course->id);
        self::validate_context($coursectx);

        require_capability('moodle/course:manageactivities', $coursectx);
        require_capability('mod/h5pactivity:addinstance', $coursectx);

        // Validar que la sección exista en el curso y no sea una subsección delegada.
        $modinfo = get_fast_modinfo($course);
        $targetsection = $modinfo->get_section_info($params['sectionnum']);
        if (!$targetsection || (method_exists($targetsection, 'is_delegated') && $targetsection->is_delegated())) {
            throw new invalid_parameter_exception('Target section does not exist in course');
        }

        // Validar que el área borrador del usuario contenga exactamente un paquete .h5p válido.
        $userctx = context_user::instance($USER->id);
        $fs = get_file_storage();
        $draftfiles = $fs->get_area_files($userctx->id, 'user', 'draft', $params['draftitemid'], 'id', false);
        if (empty($draftfiles)) {
            throw new invalid_parameter_exception('Draft area does not contain any uploaded file');
        }
        $hasH5p = false;
        foreach ($draftfiles as $f) {
            if (preg_match('/\.h5p$/i', $f->get_filename())) {
                $hasH5p = true;
                break;
            }
        }
        if (!$hasH5p) {
            throw new invalid_parameter_exception('Draft area must contain an .h5p package');
        }

        $moduleid = (int)$DB->get_field('modules', 'id', ['name' => 'h5pactivity', 'visible' => 1], MUST_EXIST);

        $factory = new \core_h5p\factory();
        $core = $factory->get_core();
        $displayconfig = \core_h5p\helper::decode_display_options($core);
        $displayoptions = \core_h5p\helper::get_display_options($core, $displayconfig);

        $cleanintro = trim((string)$params['intro']);
        $introhtml = $cleanintro !== '' ? ('<p>' . s($cleanintro) . '</p>') : '';

        $moduleinfo = new stdClass();
        $moduleinfo->modulename = 'h5pactivity';
        $moduleinfo->module = $moduleid;
        $moduleinfo->course = (int)$course->id;
        $moduleinfo->section = (int)$params['sectionnum'];
        $moduleinfo->name = $cleanname;
        $moduleinfo->intro = $introhtml;
        $moduleinfo->introformat = FORMAT_HTML;
        $moduleinfo->showdescription = 0;
        $moduleinfo->visible = $params['visible'] ? 1 : 0;
        $moduleinfo->visibleoncoursepage = 1;
        $moduleinfo->groupmode = (int)$course->groupmode;
        $moduleinfo->groupingid = (int)$course->defaultgroupingid;
        $moduleinfo->completion = COMPLETION_TRACKING_NONE;
        $moduleinfo->completionview = 0;
        $moduleinfo->completionexpected = 0;
        $moduleinfo->completiongradeitemnumber = null;
        $moduleinfo->packagefile = (int)$params['draftitemid'];
        $moduleinfo->grade = 100;
        $moduleinfo->displayoptions = $displayoptions;
        $moduleinfo->enabletracking = 1;
        $moduleinfo->grademethod = manager::GRADEHIGHESTATTEMPT;
        $moduleinfo->reviewmode = manager::REVIEWCOMPLETION;

        $created = add_moduleinfo($moduleinfo, $course);
        if (empty($created->coursemodule) || empty($created->instance)) {
            throw new moodle_exception('cannotaddnewmodule', 'error', '', 'h5pactivity');
        }

        rebuild_course_cache($course->id, true);

        $activityurl = (new moodle_url('/mod/h5pactivity/view.php', ['id' => (int)$created->coursemodule]))->out(false);
        $courseurl = (new moodle_url('/course/view.php', ['id' => (int)$course->id], 'section-' . (int)$params['sectionnum']))->out(false);

        return [
            'cmid'        => (int)$created->coursemodule,
            'instanceid'  => (int)$created->instance,
            'courseid'    => (int)$course->id,
            'sectionnum'  => (int)$params['sectionnum'],
            'name'        => $cleanname,
            'visible'     => (bool)$params['visible'],
            'activityurl' => $activityurl,
            'courseurl'   => $courseurl,
        ];
    }

    public static function execute_returns(): external_single_structure {
        return new external_single_structure([
            'cmid'        => new external_value(PARAM_INT, 'ID del course_module creado'),
            'instanceid'  => new external_value(PARAM_INT, 'ID de la instancia h5pactivity creada'),
            'courseid'    => new external_value(PARAM_INT, 'ID del curso destino'),
            'sectionnum'  => new external_value(PARAM_INT, 'Número de unidad/sección destino'),
            'name'        => new external_value(PARAM_TEXT, 'Título final de la actividad'),
            'visible'     => new external_value(PARAM_BOOL, 'Visibilidad asignada'),
            'activityurl' => new external_value(PARAM_URL, 'URL directa a la actividad H5P publicada'),
            'courseurl'   => new external_value(PARAM_URL, 'URL del curso en la unidad seleccionada'),
        ]);
    }
}
