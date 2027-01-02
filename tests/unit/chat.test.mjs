import test from 'node:test'
import assert from 'node:assert/strict'
import { structuredSearch } from '../../web/src/search.mjs'
import { profileSearch } from '../../web/src/search-profiles.mjs'
import { tokenize } from '../../web/src/search-sort.mjs'

const people = [
  {id:'d',name:'Kim Li',cn:'李美',country:'Indonesia',year:'2025',group:'62',gender:'female',major:'ME',score:'10'},
  {id:'b',name:'Kim Lin',cn:'林美',country:'Thailand',year:'2026',group:'63',gender:'female',track:'机械工程',birthday:'02-03',birthYear:'2005',score:'2'},
  {id:'a',country:'Indonesia',year:'2026',group:'62',gender:'male',track:'EE',birthday:'02-03',birthYear:'2005'},
  {id:'c',country:'Canada',year:'2026',group:'62',gender:'female',birthday:'03-03',birthYear:'2003'},
  {id:'e',birthYear:'2005'},
]
const custom = [{id:'score',name:'Exam score',kind:'number'}]
const search = query => structuredSearch(query,{people,custom,now:new Date('2026-04-04')})
const filter = query => profileSearch(query,people,undefined,{custom})
const ids = rows => rows.map(row => row.id).join('')
test('country lists share a cohort, identifiers retain standard precedence', () => {
  for (const [q,expected] of Object.entries({
    'Indo or Thai and class of 2026':'ba','school year 2026':'bac','class 62':'dac','class 62 female':'dc',
    'Indo Thai':'','(Indo or Thai) and school year 2026':'ba','not Indonesian':'bc','female and not class 62':'b',
    'Indonesian or Thai':'dba','Indonesian female':'d','female Indonesian':'d','class 62 or class 63':'dbac',
    'not (Indonesian or Thai)':'c','Indo or (Thai and school year 2026)':'dba','Indo or Thai and class 62':'da',
    'not not (female and (Thai or Indo))':'db', '国籍 泰国 性别 女':'b', 'birth year 2005':'bae',
    'ME':'db','show me EE':'a','track ME':'b','major:mech':'d','custom "Exam score":2':'b',
    'chinese name 林美':'b','english name "Kim Li"':'d',
  })) {
    const result = filter(q)
    assert.ok(!result.message,q + ' ' + result.message)
    assert.equal(ids(people.filter(result.test)),expected,q)
  }
  assert.ok(filter('Indo Thai').conflict)
})
test('token boundaries, invalid input and visibility', () => {
  assert.deepEqual(tokenize('sort / ( Age, "Kim Li")'),['sort','(','Age','"Kim Li"',')'])
  for (const q of ['me','(Indo','Thai)','()','Thai or not','Thai unknown','planet:Earth','phone:123']) assert.ok(filter(q).message,q)
  for (const q of ['sort by planet','sort by phone','age asc desc','sort by age then age','sort by custom "Hidden"']) assert.ok(search(q).message && !search(q).people,q)
})
test('permutations of filter placement, casing, separators and direction', () => {
  for (const f of ['female','Females','WOMEN']) for (const order of ['sort age','age asc','ascending AGE','age ascending']) {
    for (const sep of ['  ',' / ',', ']) for (const q of [f+sep+order,order+sep+f,'sort '+f+' by age'])
      assert.equal(ids(search(q).people), 'bcd',q)
  }
  for (const q of ['sort age class 62','class 62 sort age','sort / ascending / age / class 62'])
    assert.equal(ids(search(q).people),'acd',q)
})
test('shared comparator applies priorities to filtered rows, missing last and UUID ties', () => {
  assert.equal(ids(search('Indo or Thai school year 2026 age descending').people),'ab')
  assert.equal(ids(search('sort by age desc then country desc').people),'cbade')
  assert.equal(ids(search('sort females by custom "Exam score"').people),'bdc')
  assert.equal(ids(search('female oldest first').people),'cbd')
})
