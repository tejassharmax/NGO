/**
 * loincCommon.js
 * Lab tests as Indian reports print them ("FBS", "SGPT", "Blood Urea"), with
 * the LOINC code each name means. LOINC's own list of other names does not
 * hold most of these spellings, so without this list they would go to staff
 * every time.
 *
 * Every code and official name below was checked against LOINC through the US
 * National Library of Medicine's LOINC service on 18 Nov 2026
 * (clinicaltables.nlm.nih.gov/api/loinc_items/v3). Add a test only after the
 * same check.
 *
 * Only blood, serum and plasma tests are listed: a name printed with another
 * sample (urine, stool) goes to the full index instead (see loinc.js).
 *
 * Left out on purpose:
 *   - LDL cholesterol: a calculated result (13457-7) and a direct assay
 *     (18262-6) are different codes, and the report decides which; staff pick it.
 *   - Blood count values: bloodReportParser.js reads those into the form.
 *
 * prop is the LOINC property: MCnc mass/volume, SCnc moles/volume, CCnc
 * enzyme activity, ACnc units/volume, MFr mass fraction, Vel rate.
 */

const COMMON_TESTS = [
  { code: '1558-6', name: 'Fasting glucose [Mass/volume] in Serum or Plasma', prop: 'MCnc', names: ['glucose fasting', 'fasting glucose', 'fasting blood sugar', 'blood sugar fasting', 'fbs', 'fasting plasma glucose', 'plasma glucose fasting', 'blood glucose fasting', 'fasting blood glucose'] },
  { code: '1521-4', name: 'Glucose [Mass/volume] in Serum or Plasma --2 hours post meal', prop: 'MCnc', names: ['glucose post prandial', 'post prandial glucose', 'postprandial glucose', 'glucose postprandial', 'glucose pp', 'ppbs', 'post prandial blood sugar', 'blood sugar pp', 'blood sugar post prandial', 'plasma glucose pp', 'pp blood sugar'] },
  { code: '2345-7', name: 'Glucose [Mass/volume] in Serum or Plasma', prop: 'MCnc', names: ['glucose random', 'random glucose', 'random blood sugar', 'rbs', 'blood sugar random', 'plasma glucose random'] },
  { code: '4548-4', name: 'Hemoglobin A1c/Hemoglobin.total in Blood', prop: 'MFr', names: ['hba1c', 'hb a1c', 'glycated hemoglobin', 'glycosylated hemoglobin', 'glycated hemoglobin hba1c', 'glycosylated hemoglobin hba1c', 'glycosylated', 'glycated'] }, // "Glycosylated" alone: the name cut short where a PDF wraps it
  { code: '1920-8', name: 'Aspartate aminotransferase [Enzymatic activity/volume] in Serum or Plasma', prop: 'CCnc', names: ['sgot', 'ast', 'sgot ast', 'ast sgot', 'aspartate aminotransferase', 'aspartate transaminase'] },
  { code: '1742-6', name: 'Alanine aminotransferase [Enzymatic activity/volume] in Serum or Plasma', prop: 'CCnc', names: ['sgpt', 'alt', 'sgpt alt', 'alt sgpt', 'alanine aminotransferase', 'alanine transaminase'] },
  { code: '2093-3', name: 'Cholesterol [Mass/volume] in Serum or Plasma', prop: 'MCnc', names: ['cholesterol', 'total cholesterol', 'cholesterol total', 'serum cholesterol', 's cholesterol'] },
  { code: '2571-8', name: 'Triglyceride [Mass/volume] in Serum or Plasma', prop: 'MCnc', names: ['triglycerides', 'triglyceride', 'serum triglycerides', 's triglycerides'] },
  { code: '2085-9', name: 'Cholesterol in HDL [Mass/volume] in Serum or Plasma', prop: 'MCnc', names: ['hdl cholesterol', 'hdl', 'hdl c', 'cholesterol hdl', 'hdl cholesterol direct'] },
  { code: '13458-5', name: 'Cholesterol in VLDL [Mass/volume] in Serum or Plasma by calculation', prop: 'MCnc', names: ['vldl', 'vldl cholesterol', 'cholesterol vldl'] },
  { code: '3016-3', name: 'Thyrotropin [Units/volume] in Serum or Plasma', prop: 'ACnc', names: ['tsh', 'thyroid stimulating hormone', 'tsh ultrasensitive', 'ultrasensitive tsh'] },
  { code: '3053-6', name: 'Triiodothyronine (T3) [Mass/volume] in Serum or Plasma', prop: 'MCnc', names: ['t3', 'total t3', 't3 total', 'triiodothyronine', 'triiodothyronine t3', 'tt3', 'tri iodothyronine total', 'total tri iodothyronine', 'triiodothyronine total'] },
  { code: '3026-2', name: 'Thyroxine (T4) [Mass/volume] in Serum or Plasma', prop: 'MCnc', names: ['t4', 'total t4', 't4 total', 'thyroxine', 'thyroxine t4', 'tt4', 'thyroxine total', 'total thyroxine'] },
  { code: '3051-0', name: 'Triiodothyronine (T3) Free [Mass/volume] in Serum or Plasma', prop: 'MCnc', names: ['free t3', 'ft3', 't3 free'] },
  { code: '3024-7', name: 'Thyroxine (T4) free [Mass/volume] in Serum or Plasma', prop: 'MCnc', names: ['free t4', 'ft4', 't4 free'] },
  { code: '2132-9', name: 'Cobalamin (Vitamin B12) [Mass/volume] in Serum or Plasma', prop: 'MCnc', names: ['vitamin b12', 'vitamin b 12', 'vit b12', 'vit b 12', 'b12', 'cobalamin', 'vitamin b12 cobalamin', 'serum vitamin b12'] },
  { code: '62292-8', name: '25-Hydroxyvitamin D3+25-Hydroxyvitamin D2 [Mass/volume] in Serum or Plasma', prop: 'MCnc', names: ['vitamin d', 'vit d', 'vitamin d total', '25 oh vitamin d', '25 oh vit d', '25 hydroxy vitamin d', '25 hydroxyvitamin d', 'vitamin d 25 hydroxy', 'vitamin d 25 oh', 'total 25 oh vitamin d'] },
  { code: '2160-0', name: 'Creatinine [Mass/volume] in Serum or Plasma', prop: 'MCnc', names: ['creatinine', 'serum creatinine', 's creatinine', 'creatinine serum'] },
  { code: '3091-6', name: 'Urea [Mass/volume] in Serum or Plasma', prop: 'MCnc', names: ['urea', 'blood urea', 'serum urea', 's urea'] },
  { code: '3094-0', name: 'Urea nitrogen [Mass/volume] in Serum or Plasma', prop: 'MCnc', names: ['bun', 'blood urea nitrogen', 'urea nitrogen', 'serum urea nitrogen'] },
  { code: '3084-1', name: 'Urate [Mass/volume] in Serum or Plasma', prop: 'MCnc', names: ['uric acid', 'serum uric acid', 's uric acid', 'urate'] },
  { code: '1975-2', name: 'Bilirubin.total [Mass/volume] in Serum or Plasma', prop: 'MCnc', names: ['bilirubin total', 'total bilirubin', 'serum bilirubin total', 's bilirubin total'] },
  { code: '1968-7', name: 'Bilirubin.direct [Mass/volume] in Serum or Plasma', prop: 'MCnc', names: ['bilirubin direct', 'direct bilirubin', 'conjugated bilirubin', 'bilirubin conjugated'] },
  { code: '1971-1', name: 'Bilirubin.indirect [Mass/volume] in Serum or Plasma', prop: 'MCnc', names: ['bilirubin indirect', 'indirect bilirubin', 'unconjugated bilirubin', 'bilurubin indirect'] }, // the last as misspelt on a real report
  { code: '6768-6', name: 'Alkaline phosphatase [Enzymatic activity/volume] in Serum or Plasma', prop: 'CCnc', names: ['alkaline phosphatase', 'alp', 'serum alkaline phosphatase'] },
  { code: '2885-2', name: 'Protein [Mass/volume] in Serum or Plasma', prop: 'MCnc', names: ['total protein', 'total proteins', 'protein total', 'serum total protein'] },
  { code: '1751-7', name: 'Albumin [Mass/volume] in Serum or Plasma', prop: 'MCnc', names: ['albumin', 'serum albumin', 's albumin'] },
  { code: '17861-6', name: 'Calcium [Mass/volume] in Serum or Plasma', prop: 'MCnc', names: ['calcium', 'serum calcium', 'total calcium', 'calcium total', 's calcium'] },
  { code: '2951-2', name: 'Sodium [Moles/volume] in Serum or Plasma', prop: 'SCnc', names: ['sodium', 'serum sodium', 'sodium na', 'na'] },
  { code: '2823-3', name: 'Potassium [Moles/volume] in Serum or Plasma', prop: 'SCnc', names: ['potassium', 'serum potassium', 'potassium k'] },
  { code: '2075-0', name: 'Chloride [Moles/volume] in Serum or Plasma', prop: 'SCnc', names: ['chloride', 'serum chloride', 'chloride cl', 'cl'] },
  { code: '30341-2', name: 'Erythrocyte [Sedimentation Rate] in Blood', prop: 'Vel', names: ['esr', 'erythrocyte sedimentation rate'] },
  { code: '2498-4', name: 'Iron [Mass/volume] in Serum or Plasma', prop: 'MCnc', names: ['iron', 'serum iron'] },
  { code: '2276-4', name: 'Ferritin [Mass/volume] in Serum or Plasma', prop: 'MCnc', names: ['ferritin', 'serum ferritin'] },
  { code: '2500-7', name: 'Iron binding capacity [Mass/volume] in Serum or Plasma', prop: 'MCnc', names: ['tibc', 'total iron binding capacity'] },
  // Added 18 Nov 2026: codes as Common Lab Codes for India (NRCeS) gives them,
  // names checked the same way against the NLM LOINC service.
  { code: '2857-1', name: 'Prostate specific Ag [Mass/volume] in Serum or Plasma', prop: 'MCnc', names: ['psa', 'total psa', 'psa total', 'prostate specific antigen'] },
  { code: '2324-2', name: 'Gamma glutamyl transferase [Enzymatic activity/volume] in Serum or Plasma', prop: 'CCnc', names: ['ggt', 'ggtp', 'gamma gt', 'gamma glutamyl transferase'] },
  { code: '1759-0', name: 'Albumin/Globulin [Mass Ratio] in Serum or Plasma', prop: 'MRto', names: ['a g ratio', 'ag ratio', 'albumin globulin ratio'] },
  { code: '2777-1', name: 'Phosphate [Mass/volume] in Serum or Plasma', prop: 'MCnc', names: ['phosphorus', 'serum phosphorus', 'inorganic phosphorus', 'phosphate'] },
  { code: '28542-9', name: 'Platelet [Entitic mean volume] in Blood', prop: 'EntMeanVol', names: ['mpv', 'mean platelet volume'] },
  // Added 20 Nov 2026 from Anirudh's reports (names as printed there), each code
  // checked against the NLM LOINC service the same day. Absolute counts are
  // counts per volume (NCnc), so a percentage never takes these codes.
  { code: '1869-7', name: 'Apolipoprotein A-I [Mass/volume] in Serum or Plasma', prop: 'MCnc', names: ['apolipoprotein a1', 'apolipoprotein a 1', 'apolipoprotein a i', 'apo a1', 'apo a 1'] },
  { code: '711-2', name: 'Eosinophils [#/volume] in Blood by Automated count', prop: 'NCnc', names: ['eosinophils absolute count', 'eosinophil absolute count', 'absolute eosinophil count', 'absolute eosinophils', 'eosinophils absolute', 'aec'] },
  { code: '742-7', name: 'Monocytes [#/volume] in Blood by Automated count', prop: 'NCnc', names: ['monocytes absolute count', 'monocyte absolute count', 'absolute monocyte count', 'absolute monocytes', 'monocytes absolute'] },
  { code: '751-8', name: 'Neutrophils [#/volume] in Blood by Automated count', prop: 'NCnc', names: ['neutrophils absolute count', 'neutrophil absolute count', 'absolute neutrophil count', 'absolute neutrophils', 'neutrophils absolute', 'anc'] },
  { code: '731-0', name: 'Lymphocytes [#/volume] in Blood by Automated count', prop: 'NCnc', names: ['lymphocytes absolute count', 'lymphocyte absolute count', 'absolute lymphocyte count', 'absolute lymphocytes', 'lymphocytes absolute', 'alc'] },
  { code: '704-7', name: 'Basophils [#/volume] in Blood by Automated count', prop: 'NCnc', names: ['basophils absolute count', 'basophil absolute count', 'absolute basophil count', 'absolute basophils', 'basophils absolute'] },
  { code: '2502-3', name: 'Iron saturation [Mass Fraction] in Serum or Plasma', prop: 'MFr', names: ['transferrin saturation', 'iron saturation', 'tsat', 'saturation transferrin'] },
  { code: '27353-2', name: 'Glucose mean value [Mass/volume] in Blood Estimated from glycated hemoglobin', prop: 'MCnc', names: ['mean blood glucose', 'estimated average glucose', 'eag', 'average blood glucose'] },
  { code: '30522-7', name: 'C reactive protein [Mass/volume] in Serum or Plasma by High sensitivity method', prop: 'MCnc', names: ['hs crp', 'hscrp', 'high sensitivity crp', 'high sensitivity c reactive', 'high sensitivity c reactive protein', 'crp high sensitivity'] },
  { code: '51637-7', name: 'Plateletcrit [Volume Fraction] in Blood', prop: 'VFr', names: ['plateletcrit'] }
];

module.exports = { COMMON_TESTS };
