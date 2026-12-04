// Données factices : servies tant que les secrets ne sont pas renseignés
// (ou que la connexion Cloudflare Access n'est pas vérifiée). Rien de réel ici.
export const DEMO = {
  examDate: '2026-12-16',
  today: [
    { id: 't1', time: '08:30', title: 'Révision d’anatomie', subject: 'ana', label: 'Anatomie', done: true },
    { id: 't2', time: '10:00', title: 'Cours d’histo-embryo', subject: 'histo', label: 'Histo-embryo', done: false },
    { id: 't3', time: '12:00', title: 'Flashcards de BioCell', subject: 'biocell', label: 'BioCell', done: false },
    { id: 't4', time: '14:00', title: 'Séance de tutorat', subject: 'tut', label: 'Tutorat', done: false },
    { id: 't5', time: '16:00', title: 'QCM de biologie moléculaire', subject: 'biomol', label: 'Biomol', done: false },
    { id: 't6', time: '18:30', title: 'Exercices de maths', subject: 'maths', label: 'Maths', done: false }
  ],
  subjects: [
    { key: 'ana', name: 'Anatomie', percent: 72 },
    { key: 'bioch', name: 'BioCh', percent: 45 },
    { key: 'biocell', name: 'BioCell', percent: 63 },
    { key: 'biomol', name: 'Biomol', percent: 81 },
    { key: 'histo', name: 'Histo-embryo', percent: 38 },
    { key: 'physio', name: 'Physiologie', percent: 55 },
    { key: 'shs', name: 'SHS', percent: 90 },
    { key: 'maths', name: 'Maths', percent: 67 }
  ],
  cards: { due: 42, url: 'https://revision-id.pages.dev' },
  nextWeek: [
    { dayOffset: 0, time: '17:00', title: 'Tutorat' },
    { dayOffset: 1, time: '08:30', title: 'Cours d’anatomie' },
    { dayOffset: 3, time: '14:00', title: 'Partiel blanc' },
    { dayOffset: 4, time: '10:00', title: 'Révisions BioCell' }
  ]
};
