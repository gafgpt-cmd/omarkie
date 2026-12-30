import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkLine, extractPayload, isRedFlag } from '../shared/fold-check.mjs'

const failed = (line, source) => {
  const { checks } = checkLine(line, source, { retryAvailable: false })
  return Object.keys(checks).filter(name => checks[name] === 'fail')
}

// Intent (Catalan consent leaflets and course pages): a model line that loses a clinical qualifier of its Catalan source is refused.
test('a line that drops a Catalan qualifier fails its class, and one that keeps it passes', () => {
  const cases = [
    ['negation', 'Pacient sense dolor toràcic', 'Pacient amb dolor toràcic', 'Sense dolor toràcic'],
    ['negation', 'Mai abans de 2 mesos', 'Abans de 2 mesos', 'Mai abans de 2 mesos'],
    ['negation', 'Eviteu esforços intensos', 'Esforços intensos', 'Eviteu esforços'],
    ['negation', 'En cap cas es retira el catèter', 'Es retira el catèter', 'En cap cas es retira'],
    ['negation', 'Contraindicació: al·lèrgia al làtex', 'Al·lèrgia al làtex', 'Contraindicació: làtex'],
    ['negation', 'Tothom excepte els portadors de marcapassos', 'Tothom, els portadors de marcapassos', 'Tothom excepte portadors de marcapassos'],
    ['restriction', 'Només per via epidural', 'Per via epidural', 'Només via epidural'],
    ['condition', 'Repetir si cal, llevat que hi hagi febre', 'Repetir si cal, hi ha febre', 'Repetir si cal, llevat que hi hagi febre'],
    ['condition', 'Quan hi ha febre es retira', 'Hi ha febre: es retira', 'Es retira quan hi ha febre'],
    ['condition', 'En dejú abans de la intervenció', 'En dejú després de la intervenció', 'Dejú abans de la intervenció'],
    ['uncertainty', 'Pot causar hipotensió', 'Causa hipotensió', 'Pot causar hipotensió'],
    ['uncertainty', "L'hematoma és poc freqüent", "L'hematoma és freqüent", 'Hematoma: poc freqüent'],
    ['scope', "Dosi reduïda en insuficiència renal", 'Dosi reduïda', 'Insuficiència renal: dosi reduïda'],
    ['attribution', 'Segons la guia, 24 hores de repòs', '24 hores de repòs', 'Segons la guia, 24 hores']
  ]
  for (const [name, source, bad, good] of cases) {
    assert.ok(failed(bad, source).includes(name), `${bad} <- ${source}: ${failed(bad, source)}`)
    assert.deepEqual(failed(good, source), [], `${good} <- ${source}`)
  }
})

test('Catalan limits keep their direction', () => {
  const direction = text => extractPayload(text).number[0].direction
  assert.deepEqual(
    [
      'menys de 10 mg', 'per sota de 10 mg', 'més petit que 10 mg', 'més petit de 10 mg', 'no més gran o igual que 10 mg',
      'més de 6 mg', 'per sobre de 6 mg', 'més gran que 6 mg', 'més gran de 6 mg', 'major de 6 mg', 'major que 6 mg', 'no més petit o igual que 6 mg',
      'almenys 24 mg', 'com a mínim 24 mg', 'si més no 24 mg', 'més gran o igual que 24 mg', 'major o igual que 24 mg', 'no per sota de 24 mg', 'no menys de 24 mg', '24 mg mínim',
      'com a màxim 4 mg', 'no més de 4 mg', 'no per sobre de 4 mg', 'no més gran de 4 mg', 'més petit o igual que 4 mg', 'fins a 4 mg', '4 mg màxim', '4 mg màx'
    ].map(direction),
    [
      '<', '<', '<', '<', '<',
      '>', '>', '>', '>', '>', '>', '>',
      '≥', '≥', '≥', '≥', '≥', '≥', '≥', '≥',
      '≤', '≤', '≤', '≤', '≤', '≤', '≤', '≤'
    ]
  )
  assert.ok(failed('Més de 10 mg', 'Menys de 10 mg').includes('number'))
})

test('Catalan spelled numbers and version labels stay grounded', () => {
  for (const [word, value] of [
    ['dues', 2], ['quatre', 4], ['cinc', 5], ['sis', 6], ['vuit', 8], ['nou', 9],
    ['deu', 10], ['onze', 11], ['dotze', 12], ['vint', 20], ['trenta', 30], ['quaranta', 40]
  ]) {
    assert.deepEqual(failed(`Administrar ${value} mg`, `Administrar ${word} mg`), [], word)
    assert.ok(failed(`Administrar ${value + 1} mg`, `Administrar ${word} mg`).includes('number'), word)
  }
  assert.deepEqual(extractPayload('Protocol versió 2.4 i edició 3').number, [])
  assert.deepEqual(extractPayload('Protocol versió 2.4 i edició 3').scope.map(token => token.canonical), ['version:2.4', 'version:3'])
})

test('Catalan scope terms keep population, legal party and jurisdiction groups', () => {
  for (const [source, kept, dropped] of [
    ['Evitar en embaràs', 'Evitar en gestació', 'Evitar el fàrmac'],
    ['Contraindicat en lactància', 'Contraindicat durant l\'alletament', 'Contraindicat'],
    ['Dosi ajustada en pediatria', 'Dosi ajustada en nens', 'Dosi ajustada'],
    ['Control estricte en nounats', 'Control en lactants', 'Control estricte'],
    ['Reduir dosi en gent gran', 'Reduir dosi en ancians', 'Reduir dosi'],
    ['Ajustar en insuficiència hepàtica', 'Ajustar en cirrosi', 'Ajustar dosi'],
    ['Precaució en immunodeprimits', 'Precaució en pacients immunodeprimits', 'Precaució'],
    ['Calcular per pes en obesitat', 'Calcular per pes en pacient obès', 'Calcular per pes'],
    ['Control glucèmic en diabètics', 'Control glucèmic en diabètica', 'Control glucèmic'],
    ['Dosi per a persona adulta', 'Dosi per a adult', 'Dosi estàndard'],
    ['El llogater abona la fiança', 'L\'arrendatària abona la fiança', 'Abona la fiança'],
    ['El propietari signa el rebut', 'La propietària signa el rebut', 'Signa el rebut'],
    ['L\'adquirent assumeix l\'impost', 'El comprador assumeix l\'impost', 'Assumeix l\'impost'],
    ['El venedor entrega les claus', 'La venedora entrega les claus', 'Entrega les claus'],
    ['L\'empresari comunica el torn', 'L\'empresària comunica el torn', 'Comunica el torn'],
    ['El treballador signa l\'annex', 'La treballadora signa l\'annex', 'Signa l\'annex'],
    ['El prestatari retorna el capital', 'El deudor retorna el capital', 'Retorna el capital'],
    ['El creditor reclama el saldo', 'La creditora reclama el saldo', 'Reclama el saldo'],
    ['Vàlid a Espanya', 'Vàlid a Spain', 'Vàlid arreu'],
    ['Normativa de la Unió Europea', 'Normativa europeu', 'Normativa general'],
    ['Aprovat als Estats Units', 'Aprovat a US', 'Aprovat'],
    ['Autoritzat al Regne Unit', 'Autoritzat al UK', 'Autoritzat']
  ]) {
    assert.deepEqual(failed(kept, source), [], `${kept} <- ${source}`)
    assert.ok(failed(dropped, source).includes('scope'), `${dropped} <- ${source}`)
  }
})

test('Catalan warnings are red flags, and a denied contraindication is not', () => {
  for (const text of [
    "No s'ha de barrejar amb alcohol", "No s'ha d'administrar en nens", 'No es recomana en embarassades',
    'No administrar per via IV', 'No utilitzar en asma', 'No combinar amb IECA', 'No suspendre bruscament', 'No prescriure en embaràs', 'No donar a menors',
    'Eviteu el sol', 'Eviti el sol', 'Mai per via intratecal', 'Prohibit en lactància', 'Fàrmacs prohibits en asma', 'Combinacions prohibides',
    'Dosi màxima 4 g', 'Dosis màximes 4 g', 'Contraindicació absoluta', 'No superar 4 g', 'No excedir 4 g', 'No sobrepassar 4 g',
    'Requadre negre de seguretat', 'Advertència de toxicitat'
  ]) assert.ok(isRedFlag(text), text)
  for (const text of ['Sense contraindicacions', 'No hi ha cap contraindicació', 'No hi ha febre']) assert.ok(!isRedFlag(text), text)
})

// "sense" is an English word, "cap" is also a head, "segons" are also seconds, and "sol" is the sun.
test('look-alike words of other languages and meanings add no payload', () => {
  const payload = text => {
    const found = extractPayload(text)
    return ['negation', 'uncertainty', 'attribution', 'condition'].flatMap(name => found[name].map(token => token.raw))
  }
  for (const text of ['A sense of warmth in the leg', 'It makes sense to wait', 'Off-label in the strict sense (label)', 'Traumatisme del cap', 'Mal de cap lleu', 'Comprimir 30 segons el punt', 'Protección frente al sol', 'Nuclear RAR/RXR']) assert.deepEqual(payload(text), [], text)
  assert.equal(isRedFlag('No prescription-drug branding'), false)
  assert.deepEqual(payload('No hi ha cap risc'), ['No'], 'one Catalan negation counts once')
})
