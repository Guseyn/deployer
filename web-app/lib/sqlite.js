import { HttpError } from '#web-app/lib/http.js'
import { q, runRemote } from '#web-app/lib/ssh.js'

// SQLite files live on the droplet's disk, so they are read there, with the droplet's own python3
// (its sqlite3 module is part of Python; Ubuntu comes with it). Nothing is installed or copied, and
// the file is opened read-only (mode=ro), so a query can't change it while the app writes to it.
//
// The script gets its arguments as base64 JSON and prints one JSON object.
const READER = `
import base64, json, os, sqlite3, sys
from urllib.parse import quote

args = json.loads(base64.b64decode(sys.argv[1]))
folder = os.path.join(os.path.expanduser('~'), args['workDir'], os.path.expanduser(args['folder']))

def done(value):
    print(json.dumps(value))
    sys.exit(0)

def is_sqlite(path):
    try:
        with open(path, 'rb') as f:
            return f.read(16) == b'SQLite format 3\\0'
    except OSError:
        return False

def name(value):
    return '"' + value.replace('"', '""') + '"'

# JSON has no bytes, and a browser rounds integers above 2^53
def cell(value):
    if isinstance(value, bytes):
        return '<%d bytes>' % len(value)
    if isinstance(value, int) and abs(value) > 9007199254740991:
        return str(value)
    if isinstance(value, float) and (value != value or value in (float('inf'), float('-inf'))):
        return str(value)
    if isinstance(value, str) and len(value) > 5000:
        return value[:5000] + '…'
    return value

if not os.path.isdir(folder):
    done({'error': 'No folder ' + folder + ' on the server'})
try:
    files = [{'name': f, 'bytes': os.path.getsize(os.path.join(folder, f))} for f in sorted(os.listdir(folder)) if is_sqlite(os.path.join(folder, f))]
except OSError as error:
    done({'error': str(error)})
result = {'folder': os.path.normpath(folder), 'files': files, 'file': None, 'tables': []}
wanted = args.get('file') or (files[0]['name'] if files else None)
if wanted is None:
    done(result)
if wanted not in [f['name'] for f in files]:
    done({'error': 'No SQLite file "' + wanted + '" in ' + folder})
result['file'] = wanted

try:
    db = sqlite3.connect('file:' + quote(os.path.join(folder, wanted)) + '?mode=ro', uri=True, timeout=5)
    db.text_factory = lambda b: b.decode('utf-8', 'replace')
    names = [r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite\\\\_%' ESCAPE '\\\\' ORDER BY name")]
    columns = lambda t: [{'name': c[1], 'type': c[2], 'nullable': not c[3]} for c in db.execute('PRAGMA table_info(' + name(t) + ')')]
    table = args.get('table')
    if not table:
        result['tables'] = [{'name': t, 'rows': db.execute('SELECT count(*) FROM ' + name(t)).fetchone()[0], 'columns': columns(t)} for t in names]
        done(result)
    if table not in names:
        done({'error': 'No table "' + table + '"'})
    cols = [c['name'] for c in columns(table)]
    where, values = '', []
    if args.get('k') and args.get('v'):
        if args['k'] not in cols:
            done({'error': 'No column "' + args['k'] + '"'})
        where, values = ' WHERE instr(lower(CAST(' + name(args['k']) + ' AS TEXT)), lower(?)) > 0', [args['v']]
    total = db.execute('SELECT count(*) FROM ' + name(table) + where, values).fetchone()[0]
    size, page = args['size'], args['page']
    rows = db.execute('SELECT * FROM ' + name(table) + where + ' LIMIT ? OFFSET ?', values + [size, (page - 1) * size]).fetchall()
    done({'table': table, 'columns': cols, 'rows': [dict(zip(cols, map(cell, r))) for r in rows], 'total': total, 'page': page, 'size': size, 'pages': max(1, -(-total // size))})
except sqlite3.Error as error:
    done({'error': 'SQLite: ' + str(error)})
`

/** The remote script. args: { workDir, folder, file, table, page, size, k, v } */
export function sqliteScript(args) {
  const encoded = Buffer.from(JSON.stringify(args), 'utf-8').toString('base64')
  return `if ! command -v python3 >/dev/null; then echo '{"error": "The server has no python3, which reads SQLite files: apt install python3"}'; exit 0; fi
python3 -c ${q(READER)} ${encoded}`
}

export function parseSqlite(stdout) {
  let result
  try {
    result = JSON.parse(stdout)
  } catch {
    throw new HttpError(502, 'The server answered with something that is not JSON')
  }
  if (result.error) {
    throw new HttpError(400, result.error)
  }
  return result
}

export async function readSqlite(server, args) {
  const result = await runRemote(server, sqliteScript({ workDir: server.workDir, ...args }), { timeoutMs: 45000 })
  if (result.code !== 0) {
    throw new HttpError(502, `SSH: ${result.stderr.trim().split('\n').pop() || `exit ${result.code}`}`)
  }
  return parseSqlite(result.stdout)
}
