import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import test from 'node:test'
import vm from 'node:vm'

const root = new URL('../', import.meta.url)
const require = createRequire(import.meta.url)
const SQL = await require('../masterdb2/vendor/sql-wasm.js')()

async function setup() {
  const db = new SQL.Database()
  const query = (sql, params = []) => {
    const statement = db.prepare(sql)
    try {
      statement.bind(params)
      const rows = []
      while (statement.step()) rows.push(statement.getAsObject())
      return rows
    } finally {
      statement.free()
    }
  }
  const scalar = (sql, params) => Object.values(query(sql, params)[0] ?? {})[0]
  let inbox = []
  const context = vm.createContext({
    Date, crypto, console,
    query, scalar, run: (sql, params) => db.run(sql, params),
    snapshotForImport: async () => 'synthetic-pre-import.sqlite',
    archivePacket: async () => {},
    save: async () => {},
    listInbox: async () => inbox.map(packet => ({ kind: 'file', name: packet.filename })),
    readPacket: async (_folder, filename) => inbox.find(packet => packet.filename === filename),
    async transaction(fn) {
      db.run('BEGIN')
      try { await fn(); db.run('COMMIT') }
      catch (error) { db.run('ROLLBACK'); throw error }
    },
  })
  const modules = new Map()
  async function load(path) {
    if (modules.has(path)) return modules.get(path)
    const exports = ['query', 'scalar', 'run', 'transaction', 'snapshotForImport',
      'archivePacket', 'save', 'listInbox', 'readPacket']
    const source = path === 'masterdb2/db/db.js'
      ? exports.map(name => `export const ${name} = globalThis.${name}`).join('\n')
      : await readFile(new URL(path, root), 'utf8')
    const module = new vm.SourceTextModule(source, { context, identifier: path })
    modules.set(path, module)
    await module.link((specifier, parent) =>
      load(new URL(specifier, new URL(parent.identifier, root)).pathname.slice(root.pathname.length)))
    return module
  }
  const schema = await load('masterdb2/db/schema.js')
  await schema.evaluate()
  db.run(schema.namespace.SCHEMA_SQL)
  for (const [table, column, definition] of schema.namespace.MIGRATIONS_3_1) {
    const exists = query(`PRAGMA table_info(${table})`).some(field => field.name === column)
    if (!exists) db.run(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`)
  }
  db.run(`
    INSERT INTO provinces (province_code, province_name) VALUES ('AB', 'Alberta'), ('BC', 'British Columbia');
    INSERT INTO companies (company_id, name) VALUES (1, 'Synthetic Mill'), (2, 'Synthetic Mine');
    INSERT INTO locations (location_id, name, company_id, province) VALUES
      (1, 'Mill One', 1, 'AB'), (2, 'Mill Two', 1, 'AB'), (3, 'Mine One', 2, 'AB');
    INSERT INTO employees (employee_id, first_name, last_name, current_location_id) VALUES
      (1, 'First', 'Sample', 1), (2, 'Second', 'Sample', 1);
  `)
  const importer = await load('masterdb2/db/import-packet.js')
  await importer.evaluate()
  return {
    db, query, scalar, importer: importer.namespace,
    setInbox: packets => { inbox = packets },
  }
}

function packet(id, scheduled, location, dates) {
  return {
    packet_id: id, filename: `${id}.json`, schema_version: '1.0',
    visit: { visit_date: scheduled, province: 'AB' },
    company: { company_id: location === 3 ? 2 : 1, province: 'AB' },
    location: { location_id: location }, tech: { tech_id: 'synthetic-tech' }, rules: [],
    employees: [
      { employee_id: 1, completed_tests: dates.map(test_date => ({
        test_date, tech_id: 'imported-old-tech-id', thresholds: { left_500: 15 },
      })) },
      { employee_id: 2, skipped: true, completed_tests: [] },
    ],
  }
}

test('packet imports keep the appointment date and move only workers with the newest test', async t => {
  const { db, query, scalar, importer, setInbox } = await setup()
  t.after(() => db.close())
  const importVisit = p => importer.commitImport(p, {}, 'Synthetic tester', {
    techFolder: 'synthetic', filename: p.filename,
  })
  const roster = id => scalar('SELECT current_location_id FROM employees WHERE employee_id = ?', [id])
  const visit = packet('late-visit', '2026-10-30', 2, ['2026-11-02', '2026-11-01'])
  db.run(`INSERT INTO packets (packet_id, company_id, location_id, visit_date, filename, created_by)
    VALUES ('late-visit', 1, 2, '2026-10-30', 'late-visit.json', 'Synthetic scheduler')`)
  assert.equal((await importVisit(visit)).imported, 2)
  assert.equal(roster(1), 2)
  assert.equal(roster(2), 1)
  assert.equal(scalar("SELECT visit_date FROM packets WHERE packet_id='late-visit'"), '2026-10-30')
  assert.equal(scalar("SELECT created_by FROM packets WHERE packet_id='late-visit'"), 'Synthetic scheduler')
  assert.deepEqual(query('SELECT test_date, location_id FROM tests ORDER BY test_date'), [
    { test_date: '2026-11-01', location_id: 2 }, { test_date: '2026-11-02', location_id: 2 },
  ])

  const early = packet('early-visit', '2026-12-02', 3, ['2026-11-20'])
  setInbox([early])
  const { results } = await importer.autoImportClean([{ folder_name: 'synthetic' }], 'Synthetic tester')
  assert.equal(results[0].imported, 1)
  assert.equal(roster(1), 3)
  assert.equal(scalar("SELECT visit_date FROM packets WHERE packet_id='early-visit'"), '2026-12-02')
  assert.equal((await importVisit(packet('older-visit', '2026-10-20', 1, ['2026-10-20']))).imported, 1)
  assert.equal(roster(1), 3)
  assert.equal((await importVisit(visit)).duplicates, 2)
  assert.equal(roster(1), 3)
  assert.equal(scalar('SELECT COUNT(*) FROM tests'), 4)

  // An independent same-day test at a second location is not an inbox retry.
  assert.equal((await importVisit(packet('same-day', '2026-11-20', 2, ['2026-11-20']))).imported, 1)
  assert.equal(roster(1), 2)
  assert.equal((await importVisit(early)).duplicates, 1)
  assert.equal(roster(1), 2)
})

test('new test date follows the laptop day at UTC midnight', async () => {
  const source = await readFile(new URL('techtool2/screens/tt-test.js', root), 'utf8')
  const localTestDate = source.slice(source.indexOf('function localTestDate('), source.indexOf('function emptySlot('))
  const localTime = { getFullYear: () => 2026, getMonth: () => 11, getDate: () => 31 }
  assert.equal(vm.runInNewContext(`${localTestDate}\nlocalTestDate(localTime)`, { localTime }), '2026-12-31')
})
