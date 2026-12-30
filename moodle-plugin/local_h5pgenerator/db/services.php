<?php
// This file is part of Moodle - http://moodle.org/
//
// Moodle is free software: you can redistribute it and/or modify
// it under the terms of the GNU General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.

defined('MOODLE_INTERNAL') || die();

$functions = [
    'local_h5pgenerator_get_targets' => [
        'classname'     => \local_h5pgenerator\external\get_targets::class,
        'description'   => 'Lista los cursos y unidades/secciones donde el docente autenticado puede publicar actividades H5P.',
        'type'          => 'read',
        'capabilities'  => 'moodle/course:manageactivities, mod/h5pactivity:addinstance',
        'services'      => [MOODLE_OFFICIAL_MOBILE_SERVICE],
    ],
    'local_h5pgenerator_publish_h5p' => [
        'classname'     => \local_h5pgenerator\external\publish_h5p::class,
        'description'   => 'Crea y publica una actividad mod_h5pactivity a partir de un borrador .h5p en la unidad elegida de un curso.',
        'type'          => 'write',
        'capabilities'  => 'moodle/course:manageactivities, mod/h5pactivity:addinstance',
        'services'      => [MOODLE_OFFICIAL_MOBILE_SERVICE],
    ],
];
