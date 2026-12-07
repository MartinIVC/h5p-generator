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

use context_course;
use context_system;
use core_external\external_api;
use core_external\external_function_parameters;
use core_external\external_multiple_structure;
use core_external\external_single_structure;
use core_external\external_value;

/**
 * Devuelve cursos y secciones donde el usuario actual tiene permiso para publicar actividades H5P.
 */
class get_targets extends external_api {

    public static function execute_parameters(): external_function_parameters {
        return new external_function_parameters([]);
    }

    public static function execute(): array {
        global $USER;

        self::validate_parameters(self::execute_parameters(), []);
        self::validate_context(context_system::instance());

        if (isguestuser($USER)) {
            return ['courses' => []];
        }

        $enrolled = enrol_get_my_courses(['id', 'shortname', 'fullname', 'visible'], 'fullname ASC');
        $courses = [];

        foreach ($enrolled as $course) {
            $coursectx = context_course::instance($course->id);
            if (!has_capability('moodle/course:manageactivities', $coursectx)
                    || !has_capability('mod/h5pactivity:addinstance', $coursectx)) {
                continue;
            }

            $modinfo = get_fast_modinfo($course);
            $sections = [];
            foreach ($modinfo->get_section_info_all() as $section) {
                if (method_exists($section, 'is_delegated') && $section->is_delegated()) {
                    continue;
                }
                $secnum = (int)$section->section;
                $secname = trim((string)get_section_name($course, $section));
                if ($secname === '') {
                    $secname = $secnum === 0 ? get_string('general') : ('Sección ' . $secnum);
                }
                $sections[] = [
                    'sectionnum' => $secnum,
                    'name'       => $secname,
                    'visible'    => !empty($section->visible),
                ];
            }

            $courses[] = [
                'id'        => (int)$course->id,
                'shortname' => (string)$course->shortname,
                'fullname'  => (string)format_string($course->fullname, true, ['context' => $coursectx]),
                'sections'  => $sections,
            ];
        }

        return ['courses' => $courses];
    }

    public static function execute_returns(): external_single_structure {
        return new external_single_structure([
            'courses' => new external_multiple_structure(
                new external_single_structure([
                    'id'        => new external_value(PARAM_INT, 'ID del curso'),
                    'shortname' => new external_value(PARAM_TEXT, 'Código o nombre corto del curso'),
                    'fullname'  => new external_value(PARAM_TEXT, 'Nombre completo del curso'),
                    'sections'  => new external_multiple_structure(
                        new external_single_structure([
                            'sectionnum' => new external_value(PARAM_INT, 'Número de sección/unidad'),
                            'name'       => new external_value(PARAM_TEXT, 'Nombre visible de la unidad'),
                            'visible'    => new external_value(PARAM_BOOL, 'Si la sección es visible para estudiantes'),
                        ])
                    ),
                ])
            ),
        ]);
    }
}
