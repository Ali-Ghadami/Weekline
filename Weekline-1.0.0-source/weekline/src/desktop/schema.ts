import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'

export const hierarchyChange = "kind IN ('create','edit','missionDone','reorder','archive','example')"

const nodeColumns = `
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 180),
  description TEXT NOT NULL CHECK(length(description)<=5000),
  sortOrder INTEGER NOT NULL CHECK(sortOrder>=0),
  createdAt INTEGER NOT NULL,
  archivedAt INTEGER,
  version INTEGER NOT NULL REFERENCES changes(revision)`

// Store the original labels and wall times in each revision, even when
// a hierarchy edit or archive changed many bookings with one command.
function state(row: 'OLD' | 'NEW') {
  return `json_object(
    'date',${row}.date,'start',${row}.start,'end',${row}.end,
    'zone',${row}.zone,'startOffset',${row}.startOffset,'endOffset',${row}.endOffset,
    'startUtc',${row}.startUtc,'endUtc',${row}.endUtc,
    'completedAt',${row}.completedAt,'cancelledAt',${row}.cancelledAt,
    'title',${row}.title,'activityTitle',${row}.activityTitle,
    'stageTitle',${row}.stageTitle,'color',${row}.color
  )`
}

const schema = `
CREATE TABLE changes (
  revision INTEGER PRIMARY KEY,
  requestId TEXT NOT NULL UNIQUE,
  fingerprint TEXT NOT NULL,
  kind TEXT NOT NULL,
  committedAt INTEGER NOT NULL
) STRICT;
CREATE INDEX hierarchy_change ON changes(revision) WHERE ${hierarchyChange};
CREATE TABLE activities (
  ${nodeColumns},
  color TEXT NOT NULL,
  createdDay TEXT NOT NULL,
  archivedDay TEXT
) STRICT;
CREATE TABLE stages (
  ${nodeColumns},
  activityId TEXT NOT NULL REFERENCES activities(id)
) STRICT;
CREATE TABLE missions (
  ${nodeColumns},
  stageId TEXT NOT NULL REFERENCES stages(id),
  estimate INTEGER CHECK(estimate BETWEEN 1 AND 1440),
  priority TEXT CHECK(priority IN ('low','medium','high')),
  completedAt INTEGER
) STRICT;
CREATE INDEX stage_parent ON stages(activityId,sortOrder);
CREATE INDEX mission_parent ON missions(stageId,sortOrder);
CREATE TABLE weeklyTargets (
  activityId TEXT NOT NULL REFERENCES activities(id),
  effective TEXT NOT NULL,
  target INTEGER NOT NULL CHECK(target BETWEEN 1 AND 999),
  version INTEGER NOT NULL REFERENCES changes(revision),
  PRIMARY KEY(activityId,effective)
) STRICT;
CREATE TABLE settings (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1),
  zone TEXT NOT NULL,
  theme TEXT NOT NULL CHECK(theme IN ('system','dark','light')),
  interval INTEGER NOT NULL CHECK(interval IN (15,30,60)),
  fromHour INTEGER NOT NULL CHECK(fromHour>=0),
  toHour INTEGER NOT NULL CHECK(toHour<=24 AND toHour>fromHour),
  autoAdvance INTEGER NOT NULL CHECK(autoAdvance IN (0,1)),
  version INTEGER NOT NULL
) STRICT;
CREATE TABLE weekRules (
  effective TEXT PRIMARY KEY,
  firstDay INTEGER NOT NULL CHECK(firstDay IN (1,6)),
  version INTEGER NOT NULL
) STRICT;
INSERT INTO weekRules VALUES ('0001-01-01',1,0);
CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  missionId TEXT NOT NULL REFERENCES missions(id),
  title TEXT NOT NULL, stageTitle TEXT NOT NULL, activityTitle TEXT NOT NULL, color TEXT NOT NULL,
  date TEXT NOT NULL,
  zone TEXT NOT NULL,
  start INTEGER NOT NULL CHECK(start>=0),
  end INTEGER NOT NULL CHECK(end<=1440 AND end>start),
  startFold TEXT, endFold TEXT,
  startOffset TEXT NOT NULL, endOffset TEXT NOT NULL,
  startUtc INTEGER NOT NULL, endUtc INTEGER NOT NULL CHECK(endUtc>startUtc),
  createdAt INTEGER NOT NULL, completedAt INTEGER,
  cancelledAt INTEGER CHECK(cancelledAt IS NULL OR completedAt IS NULL),
  version INTEGER NOT NULL REFERENCES changes(revision)
) STRICT;
CREATE INDEX session_mission ON sessions(missionId);
CREATE INDEX session_day ON sessions(date,startUtc,endUtc) WHERE cancelledAt IS NULL;
CREATE INDEX session_time ON sessions(startUtc,endUtc) WHERE cancelledAt IS NULL;
CREATE VIEW bookings AS
  SELECT s.*, m.stageId, g.activityId
    FROM sessions s JOIN missions m ON m.id=s.missionId JOIN stages g ON g.id=m.stageId
    WHERE s.cancelledAt IS NULL;
CREATE TABLE sessionEvents (
  sessionId TEXT NOT NULL REFERENCES sessions(id),
  revision INTEGER NOT NULL REFERENCES changes(revision),
  action TEXT NOT NULL,
  oldDate TEXT, newDate TEXT NOT NULL,
  previousState TEXT, newState TEXT NOT NULL,
  schemaVersion INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY(sessionId,revision)
) STRICT;
CREATE INDEX history_before ON sessionEvents(oldDate);
CREATE INDEX history_after ON sessionEvents(newDate);
CREATE TRIGGER on_booking AFTER INSERT ON sessions BEGIN
  INSERT INTO sessionEvents(sessionId,revision,action,newDate,newState)
    VALUES(NEW.id,NEW.version,'Scheduled',NEW.date,${state('NEW')});
END;
CREATE TRIGGER on_booking_edit AFTER UPDATE ON sessions BEGIN
  INSERT INTO sessionEvents(sessionId,revision,action,oldDate,newDate,previousState,newState)
    VALUES(NEW.id,NEW.version,
      CASE WHEN NEW.cancelledAt IS NOT NULL THEN 'Cancelled'
           WHEN OLD.completedAt IS NULL AND NEW.completedAt IS NOT NULL THEN 'Completed'
           WHEN OLD.completedAt IS NOT NULL AND NEW.completedAt IS NULL THEN 'Reopened'
           WHEN OLD.startUtc<>NEW.startUtc OR OLD.endUtc<>NEW.endUtc THEN 'Rescheduled'
           ELSE 'Updated' END,
      OLD.date,NEW.date,${state('OLD')},${state('NEW')});
END;
PRAGMA user_version=1;
`

export function initialize(db: DatabaseSync, filename: string, zone: string) {
  db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA trusted_schema=OFF;')
  const version = db.prepare('PRAGMA user_version').get()!.user_version
  if (version !== 0 && version !== 1) throw new Error('This planner needs a newer version of Weekline.')
  db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;')
  if (version === 1) return
  if (filename !== ':memory:' && db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table'").get()) {
    db.prepare('VACUUM INTO ?').run(`${filename}.v${version}.${randomUUID()}.bak`)
  }
  db.exec('BEGIN IMMEDIATE')
  try {
    db.exec(schema)
    db.prepare("INSERT INTO settings VALUES(1,?,'system',30,5,24,1,0)").run(zone)
    db.exec('COMMIT')
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK')
    throw error
  }
}
