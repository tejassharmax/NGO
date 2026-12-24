/**
 * conditions.js
 * What a family is offered while typing a member's medical conditions and allergies, so
 * "diabtes" is saved as "Diabetes". Anything else can still be typed.
 *
 * The conditions are the ones Indian health insurers ask about as pre-existing diseases,
 * plus common long-term ones. No commas in a name: a comma separates one from the next.
 */

export const CONDITIONS = [
  'Diabetes', 'Pre-diabetes', 'High blood pressure (hypertension)', 'High cholesterol',
  'Thyroid disorder', 'Hypothyroidism (underactive thyroid)', 'Hyperthyroidism (overactive thyroid)', 'Asthma', 'COPD', 'Tuberculosis', 'Sleep apnoea',
  'Heart disease', 'Heart attack in the past', 'Congenital heart disease', 'Heart valve disease', 'Stroke', 'Varicose veins',
  'Epilepsy', 'Migraine', 'Parkinson’s disease', 'Alzheimer’s disease', 'Multiple sclerosis', 'Depression', 'Anxiety',
  'Chronic kidney disease', 'Kidney stones', 'Chronic liver disease', 'Fatty liver', 'Hepatitis B', 'Hepatitis C', 'HIV / AIDS',
  'Gallstones', 'Pancreatitis', 'Acidity (GERD)', 'Stomach ulcer', 'Crohn’s disease', 'Ulcerative colitis', 'Piles', 'Hernia',
  'Arthritis', 'Rheumatoid arthritis', 'Osteoporosis', 'Slipped disc', 'Avascular necrosis', 'Gout', 'Cancer', 'Sarcoidosis',
  'Anaemia', 'Thalassaemia', 'Sickle cell disease', 'Haemophilia', 'PCOS', 'Endometriosis', 'Fibroids', 'Enlarged prostate',
  'Psoriasis', 'Eczema', 'Vitiligo', 'Hearing loss', 'Cataract', 'Glaucoma', 'Obesity'
];

export const ALLERGIES = [
  'Penicillin', 'Amoxicillin', 'Sulfa drugs', 'Aspirin', 'Ibuprofen', 'Diclofenac', 'Paracetamol', 'Anaesthesia', 'Contrast dye', 'Iodine',
  'Peanuts', 'Tree nuts', 'Milk', 'Eggs', 'Wheat (gluten)', 'Soya', 'Fish', 'Prawns and shellfish', 'Sesame', 'Mustard',
  'Dust', 'Pollen', 'Mould', 'Pets', 'Insect stings', 'Latex', 'Nickel'
];
