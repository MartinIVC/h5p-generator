'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { packH5PPackage } = require('../../backend/h5pPacker');

const SAMPLE_ACTIVITIES = [
  {
    type: 'questionset',
    title: 'Seed QuestionSet',
    items: [
      {
        pregunta: '¿Qué principio busca la regla de respaldo 3-2-1?',
        opciones: ['Mantener copias redundantes y una fuera del sitio.', 'Usar un solo disco duro.', 'Eliminar copias antiguas.', 'Evitar cifrar backups.'],
        respuestaCorrecta: 'Mantener copias redundantes y una fuera del sitio.',
        retroalimentacion: 'Reduce el riesgo ante fallos físicos.'
      },
      {
        pregunta: '¿Qué asegura la integridad de la información?',
        opciones: ['Que los datos no sean alterados sin autorización.', 'Que todo sea público.', 'Que el archivo ocupe menos espacio.', 'Que no requiera contraseña.'],
        respuestaCorrecta: 'Que los datos no sean alterados sin autorización.',
        retroalimentacion: 'La integridad protege la exactitud del dato.'
      }
    ]
  },
  {
    type: 'multichoice',
    title: 'Seed MultiChoice',
    items: [
      {
        pregunta: '¿Qué protocolo cifra el tráfico web HTTPS?',
        opciones: ['TLS', 'FTP', 'Telnet', 'ARP'],
        respuestaCorrecta: 'TLS',
        retroalimentacion: 'TLS provee confidencialidad e integridad en HTTPS.'
      }
    ]
  },
  {
    type: 'truefalse',
    title: 'Seed TrueFalse',
    items: [
      {
        afirmacion: 'El almacenamiento cifrado protege los tokens locales en reposo.',
        esVerdadera: true,
        retroalimentacionCorrecta: 'Correcto.',
        retroalimentacionIncorrecta: 'Revisa el principio de confidencialidad.'
      }
    ]
  },
  {
    type: 'singlechoiceset',
    title: 'Seed SingleChoiceSet',
    items: [
      { pregunta: 'Sigla del sistema de gestión de aprendizaje', opciones: ['LMS', 'DNS', 'SMTP', 'DHCP'], respuestaCorrecta: 'LMS' },
      { pregunta: 'Estándar de actividades interactivas abiertas', opciones: ['H5P', 'BMP', 'WAV', 'GIF'], respuestaCorrecta: 'H5P' }
    ]
  },
  {
    type: 'blanks',
    title: 'Seed Blanks',
    items: [
      { textoAntes: 'El protocolo', respuesta: 'HTTPS', textoDespues: 'cifra la comunicación web.', pista: 'Versión segura de HTTP' },
      { textoAntes: 'Un', respuesta: 'token', textoDespues: 'autentica solicitudes REST.', pista: 'Credencial personal' }
    ]
  },
  {
    type: 'dragtext',
    title: 'Seed DragText',
    items: [
      { textoAntes: 'La', palabra: 'confidencialidad', textoDespues: 'evita accesos no autorizados.', pista: 'Pilar CIA' },
      { textoAntes: 'La', palabra: 'disponibilidad', textoDespues: 'asegura acceso oportuno.', pista: 'Pilar CIA' }
    ]
  },
  {
    type: 'summary',
    title: 'Seed Summary',
    items: [
      { afirmacionCorrecta: 'Los archivos H5P se empaquetan como archivos ZIP estándar.', distractores: ['H5P requiere Flash Player.', 'H5P solo funciona sin navegador.'], pista: '' },
      { afirmacionCorrecta: 'Moodle 4.5 integra reproducción nativa de actividades H5P.', distractores: ['Moodle eliminó soporte H5P en 4.x.', 'Moodle exige compilar código C++ por actividad.'], pista: '' }
    ]
  },
  {
    type: 'sortparagraphs',
    title: 'Seed SortParagraphs',
    items: [
      { parrafo: 'Primero se carga el apunte docente en la aplicación.' },
      { parrafo: 'Luego se revisan y editan las preguntas generadas.' },
      { parrafo: 'Finalmente se exporta el archivo H5P hacia Moodle.' }
    ]
  },
  {
    type: 'crossword',
    title: 'Seed Crossword',
    items: [
      { pista: 'Conjunto de información estructurada', palabra: 'DATOS' },
      { pista: 'Infraestructura de interconexión', palabra: 'REDES' }
    ]
  },
  {
    type: 'findthewords',
    title: 'Seed FindTheWords',
    items: [
      { palabra: 'datos' },
      { palabra: 'redes' },
      { palabra: 'clave' }
    ]
  },
  {
    type: 'accordion',
    title: 'Seed Accordion',
    items: [
      { titulo: 'Confidencialidad', explicacion: 'Garantiza que la información sea accesible solo a personas autorizadas.' },
      { titulo: 'Integridad', explicacion: 'Asegura exactitud y completitud de los datos.' }
    ]
  },
  {
    type: 'flashcards',
    title: 'Seed Flashcards',
    items: [
      { pregunta: '¿Qué significa LMS?', respuesta: 'Learning Management System.', pista: 'Ejemplo: Moodle' },
      { pregunta: '¿Qué extensión usan los paquetes H5P?', respuesta: '.h5p', pista: 'Archivo comprimido ZIP' }
    ]
  }
];

(async () => {
  const outDir = process.argv[2] ? path.resolve(process.argv[2]) : path.join(__dirname, '.tmp-seed');
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  for (const sample of SAMPLE_ACTIVITIES) {
    const packed = await packH5PPackage(sample.type, sample.items, { title: sample.title });
    const outFile = path.join(outDir, `seed-${sample.type}.h5p`);
    fs.writeFileSync(outFile, packed.bytes);
  }
  console.log(`SEED_PACKAGES_READY: ${SAMPLE_ACTIVITIES.length} -> ${outDir}`);
})().catch(err => {
  console.error('Error generando paquetes semilla H5P:', err);
  process.exit(1);
});
