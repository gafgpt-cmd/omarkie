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
  assert.deepEqual(['menys de 10 mg', 'més de 6 mg', 'almenys 24 mg', 'com a màxim 4 mg', 'no més de 4 mg', 'fins a 4 mg', '4 mg màxim'].map(direction), ['<', '>', '≥', '≤', '≤', '≤', '≤'])
  assert.ok(failed('Més de 10 mg', 'Menys de 10 mg').includes('number'))
})

test('Catalan warnings are red flags, and a denied contraindication is not', () => {
  for (const text of ["No s'ha de barrejar amb alcohol", 'No es recomana en embarassades', 'Eviteu el sol', 'Mai per via intratecal', 'Dosi màxima 4 g', 'Contraindicació absoluta', 'No superar 4 g']) assert.ok(isRedFlag(text), text)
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
