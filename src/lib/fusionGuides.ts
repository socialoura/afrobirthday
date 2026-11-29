import type { FusionGuideSlug } from "./fusionGuideRoutes";

type Guide = {
  label: string;
  title: string;
  introduction: string;
  video?: 1 | 2 | 3 | 4;
  artwork?: string;
  sections: { title: string; text: string }[];
  questions?: { question: string; answer: string }[];
  related: FusionGuideSlug[];
};

export const fusionGuides: Record<FusionGuideSlug, Guide> = {
  "cadeau-video-60-ans": {
    label: "Cadeau pour les 60 ans",
    title: "Un cadeau vidéo pour fêter ses 60 ans",
    introduction: "Une photo qui rappelle un bon souvenir, quelques mots de la famille et une danse filmée pour la personne qui fête ses 60 ans.",
    video: 3,
    sections: [
      { title: "Choisis la photo qu’elle voudra revoir", text: "Une photo d’enfance, un portrait récent ou un souvenir de vacances peuvent tous faire mouche. Choisis une image où la personne est reconnaissable, même sur un écran de téléphone." },
      { title: "Prépare le moment de la surprise", text: "Diffuse la vidéo au moment du gâteau ou juste après le discours de la famille. Si quelqu’un est loin, envoie-lui le lien pour qu’il puisse regarder aussi." },
    ],
    questions: [
      { question: "Que peut-on écrire pour des 60 ans ?", answer: "Par exemple : « Joyeux 60 ans, Maman ! Merci pour tous nos souvenirs. On t’aime ! »" },
      { question: "Peut-on signer au nom de la famille ?", answer: "Oui. Ajoute « de toute la famille » dans le message que tu envoies à l’équipe." },
    ],
    related: ["cadeau-anniversaire-parents", "idees-messages", "tarifs"],
  },
  "cadeau-anniversaire-parents": {
    label: "Cadeau pour maman ou papa",
    title: "Une vidéo d’anniversaire pour maman ou papa",
    introduction: "Offre un message qu’ils reconnaîtront tout de suite. Prends la photo d’un souvenir à vous, ajoute leur surnom et laisse l’équipe filmer la surprise.",
    video: 3,
    artwork: "birthday",
    sections: [
      { title: "Pour maman", text: "Pense à une petite habitude qui vous fait sourire. Une phrase comme « Maman, aujourd’hui, on danse pour toi. Joyeux anniversaire ! » peut suffire." },
      { title: "Pour papa", text: "Glisse une référence à sa blague favorite, à son équipe ou à sa chanson fétiche. Tu peux ajouter la musique en option lors de la personnalisation." },
    ],
    questions: [
      { question: "Dois-je choisir une photo récente ?", answer: "Une ancienne photo fonctionne aussi. Privilégie une image nette et assez lumineuse pour que l’on reconnaisse la personne." },
      { question: "La vidéo peut-elle être un cadeau de nous tous ?", answer: "Oui. Tu peux écrire « de tes enfants » ou « de toute la famille » dans le message." },
    ],
    related: ["cadeau-video-60-ans", "idees-messages", "cadeau-anniversaire-distance"],
  },
  "cadeau-anniversaire-derniere-minute": {
    label: "Cadeau de dernière minute",
    title: "Un cadeau vidéo d’anniversaire à la dernière minute",
    introduction: "Si la fête approche, prépare une photo, un court message et l’adresse e-mail où tu souhaites recevoir la vidéo. Tu pourras choisir la livraison Express dans le formulaire.",
    artwork: "congratulations",
    sections: [
      { title: "Compare les deux délais", text: "La livraison Standard prend 24 à 48 heures. L’option Express prévoit 12 à 24 heures. Regarde l’heure de la fête avant de choisir." },
      { title: "Garde la personnalisation simple", text: "Utilise une photo que tu as déjà, écris le prénom et une phrase d’anniversaire, puis laisse l’équipe choisir la musique si tu n’as pas de morceau en tête." },
    ],
    questions: [
      { question: "Est-ce possible de recevoir la vidéo dans l’heure ?", answer: "Le délai Express affiché est de 12 à 24 heures. Prévois ce créneau avant de commander." },
      { question: "Où voir le supplément Express ?", answer: "La page Tarifs indique le supplément et le formulaire met à jour le total quand tu sélectionnes Express." },
    ],
    related: ["tarifs", "idees-messages", "cadeau-anniversaire-distance"],
  },
  "cadeau-collegue": {
    label: "Cadeau pour un collègue",
    title: "Une surprise vidéo pour un collègue",
    introduction: "Pour un anniversaire au bureau ou un départ, rassemble les idées de l’équipe et signe le message au nom de tous. Une personne peut se charger de la commande.",
    video: 4,
    sections: [
      { title: "Fais passer un souvenir d’équipe", text: "Choisissez ensemble un souvenir que votre collègue aimera retrouver : un projet réussi, une expression qu’il répète souvent ou la pause café devenue un rituel." },
      { title: "Prépare le partage", text: "Prévois de lancer la vidéo au début du pot ou à la fin d’un appel d’équipe. Tu peux aussi envoyer le lien dans votre canal de discussion." },
    ],
    questions: [
      { question: "Faut-il que chaque collègue crée un compte ?", answer: "Une seule personne remplit le formulaire avec la photo, le message commun et son adresse de livraison." },
      { question: "Peut-on l’offrir à une équipe à distance ?", answer: "Oui. Partage le lien reçu par e-mail ou lance la vidéo pendant une réunion en visioconférence." },
    ],
    related: ["cadeau-depart-retraite", "exemples", "tarifs"],
  },
  "cadeau-depart-retraite": {
    label: "Cadeau de départ à la retraite",
    title: "Un cadeau vidéo pour son départ à la retraite",
    introduction: "Dis-lui ce qui va te manquer et souhaite-lui une belle suite. Une bonne phrase de départ vient souvent d’un souvenir précis.",
    artwork: "retirement",
    sections: [
      { title: "Un merci qui lui ressemble", text: "Pour un collègue, rappelle ce qu’il a apporté à l’équipe. Pour un parent, cite ce qu’il attend de cette nouvelle étape, comme un voyage ou du temps avec ses proches." },
      { title: "Pour accompagner le pot de départ", text: "Choisis une photo de groupe où la personne se distingue ou son portrait préféré. Garde la vidéo pour la fin des discours, puis transmets-lui le lien." },
    ],
    questions: [
      { question: "Peut-on mettre un message de retraite ?", answer: "Écris ton texte de départ dans le champ du message et ajoute le prénom de la personne. Par exemple : « Merci pour tout, Jean. Belle retraite de la part de toute l’équipe ! »" },
      { question: "Quelle musique choisir ?", answer: "Choisis un morceau lié à un souvenir partagé, ou laisse l’équipe choisir la musique." },
    ],
    related: ["cadeau-collegue", "exemples", "tarifs"],
  },
  "cadeau-anniversaire-mariage": {
    label: "Cadeau d’anniversaire de mariage",
    title: "Une vidéo pour leur anniversaire de mariage",
    introduction: "Une photo du couple et quelques mots sur leur histoire. Tu peux aussi ajouter la chanson qui leur rappelle le jour où ils se sont dit oui.",
    artwork: "anniversary",
    sections: [
      { title: "Choisis un souvenir à deux", text: "Une photo du mariage, du premier voyage ou d’un anniversaire récent donne le ton. Dans le message, écris leurs deux prénoms et le nombre d’années que vous célébrez." },
      { title: "Offre la vidéo pendant le repas", text: "Pour une fête de famille, prépare la vidéo à l’avance et lance-la au moment du toast. Pour une soirée à deux, accompagne le lien d’un mot personnel." },
    ],
    questions: [
      { question: "Peut-on ajouter la chanson du mariage ?", answer: "Oui. Choisis la musique personnalisée dans le formulaire, puis ajoute un lien ou un fichier audio." },
      { question: "Quel message envoyer à un couple ?", answer: "Par exemple : « Léa et Paul, joyeux 25 ans de mariage ! On vous souhaite encore plein de belles aventures. »" },
    ],
    related: ["cadeau-anniversaire-distance", "exemples", "tarifs"],
  },
  "cadeau-anniversaire-distance": {
    label: "Cadeau d’anniversaire à distance",
    title: "Fêter un anniversaire à distance avec une vidéo",
    introduction: "Même quand tu ne peux pas venir à la fête, tu peux partager un moment avec la personne qui compte pour toi. Prépare la vidéo, puis choisis quand lui envoyer la surprise.",
    video: 2,
    sections: [
      { title: "Pense à son heure locale", text: "Si vous vivez dans deux fuseaux horaires différents, vérifie l’heure du repas ou de l’appel avant de choisir ton délai. Tu peux recevoir la vidéo d’avance et garder le lien jusqu’au bon moment." },
      { title: "Choisis comment lui faire découvrir le cadeau", text: "Envoie le lien sur WhatsApp avec un mot, ou garde-le pour un appel vidéo. Si des proches sont sur place, demande-leur de lancer la vidéo pendant la fête." },
    ],
    questions: [
      { question: "À quelle adresse arrive la vidéo ?", answer: "L’e-mail de livraison est celui que tu saisis au moment de commander. Tu peux garder la surprise en utilisant ta propre adresse." },
      { question: "Puis-je partager le lien avec d’autres proches ?", answer: "Oui. Tu peux partager le lien reçu par e-mail avec les personnes avec qui tu veux regarder la vidéo." },
    ],
    related: ["cadeau-anniversaire-derniere-minute", "idees-messages", "exemples"],
  },
  exemples: {
    label: "Exemples de vidéos",
    title: "Des vidéos personnalisées, déjà offertes à de vrais clients",
    introduction: "Regarde comment l’équipe montre la photo, annonce le message et fait de chaque demande une vidéo différente.",
    sections: [
      { title: "Qu’est-ce que je peux reprendre de ces exemples ?", text: "Choisis le ton qui te parle. Tu peux ensuite envoyer ta propre photo, écrire ton message et choisir la musique dans le formulaire." },
    ],
    related: ["cadeau-video-60-ans", "cadeau-collegue", "tarifs"],
  },
  tarifs: {
    label: "Tarifs et délais",
    title: "Tarifs et délais des vidéos AfroBirthday",
    introduction: "Compare le prix de la vidéo, les suppléments et les délais de livraison avant de préparer ta commande.",
    sections: [
      { title: "Ce qui est inclus", text: "L’équipe filme une vidéo avec ta photo et ton message. La musique choisie par l’équipe et la livraison Standard sont incluses. Tu reçois la vidéo par e-mail." },
    ],
    questions: [
      { question: "Quand voir le total ?", answer: "Le récapitulatif du formulaire se met à jour quand tu modifies les options. Tu peux vérifier le total affiché à l’étape de paiement avant de confirmer." },
      { question: "Quand commencer si la date approche ?", answer: "Prends en compte les 24 à 48 heures en Standard ou les 12 à 24 heures en Express avant de choisir ton option." },
    ],
    related: ["cadeau-anniversaire-derniere-minute", "exemples", "idees-messages"],
  },
  "idees-messages": {
    label: "Idées de messages d’anniversaire",
    title: "Des idées de messages courts pour ta vidéo d’anniversaire",
    introduction: "Choisis un message, copie-le et adapte-le avec un prénom ou un souvenir. Chaque exemple tient dans la limite de 100 caractères du formulaire.",
    artwork: "birthday",
    sections: [],
    related: ["cadeau-anniversaire-parents", "cadeau-video-60-ans", "cadeau-collegue"],
  },
};

export const fusionMessageIdeas = [
  { label: "Touchant", messages: ["Joyeux anniversaire, Léa ! Que cette journée te rende un peu de toute la joie que tu nous donnes.", "Papa, merci pour tous nos souvenirs. Joyeux anniversaire, on t’aime !", "Joyeux 60 ans, Maman ! On est fiers de toi et heureux de fêter ce moment ensemble."] },
  { label: "Drôle", messages: ["Joyeux anniversaire, Sam ! Compte les parts de gâteau plutôt que les bougies.", "Joyeux anniversaire, Alex ! On te laisse choisir la musique, mais pas couper à la danse."] },
  { label: "Pour un collègue", messages: ["Joyeux anniversaire, Camille ! Aujourd’hui, pause café prolongée. De la part de toute l’équipe.", "Joyeux anniversaire, Max ! Merci pour ta bonne humeur, même le lundi matin."] },
  { label: "À distance", messages: ["Joyeux anniversaire, Lina ! Même de loin, je fête cette journée avec toi.", "Joyeux anniversaire, Paul ! On t’attend pour la prochaine part de gâteau ensemble."] },
] as const;
