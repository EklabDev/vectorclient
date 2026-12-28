import { command, query } from '../arcade/client';
import { knowledgeDbName } from '../arcade/config';
import { parseMaybeJson } from '../arcade/sql';
import { bootstrapKnowledgeDb } from '../arcade/bootstrap';

export type GraphEntityType =
  | 'Organization'
  | 'Program'
  | 'Location'
  | 'Schedule'
  | 'Contact'
  | 'WebPage'
  | 'ChunkRef';

export type GraphRelType = 'OFFERS' | 'LOCATED_AT' | 'HAS_SCHEDULE' | 'HAS_CONTACT' | 'MENTIONS';

const VERTEX_TYPES = new Set<GraphEntityType>([
  'Organization',
  'Program',
  'Location',
  'Schedule',
  'Contact',
  'WebPage',
  'ChunkRef',
]);

const REL_TYPES = new Set<GraphRelType>(['OFFERS', 'LOCATED_AT', 'HAS_SCHEDULE', 'HAS_CONTACT', 'MENTIONS']);

/**
 * Each knowledge source (schema or scrape source) owns its own part of the graph. The source id is
 * in the key and edges only join entities of one source, so a lookup limited to the linked sources
 * cannot reach another one. Rows written before this format never match and stay hidden.
 */
function entityKey(userId: string, sourceId: string, type: string, name: string): string {
  return `${userId}:${sourceId}:${type}:${name.trim().toLowerCase()}`;
}

function entityKeys(userId: string, sourceIds: string[], type: GraphEntityType, name: string): string[] {
  if (!VERTEX_TYPES.has(type)) throw new Error(`Invalid entity type: ${type}`);
  return [...new Set(sourceIds)].map((sourceId) => entityKey(userId, sourceId, type, name));
}

function db(userId: string): string {
  return knowledgeDbName(userId);
}

export class ArcadeGraphService {
  static async ensureDb(userId: string): Promise<void> {
    await bootstrapKnowledgeDb(userId);
  }

  static isEnabled(): boolean {
    return true;
  }

  /** Omit props to make sure the entity exists without overwriting details already stored. */
  static async upsertEntity(
    userId: string,
    sourceId: string,
    type: GraphEntityType,
    name: string,
    props?: Record<string, unknown>
  ): Promise<void> {
    if (!VERTEX_TYPES.has(type)) throw new Error(`Invalid entity type: ${type}`);
    await this.ensureDb(userId);
    const key = entityKey(userId, sourceId, type, name);
    const existing = await query(db(userId), `SELECT FROM ${type} WHERE key = :key`, { key });
    if (existing[0]) {
      if (!props) return;
      await command(db(userId), `UPDATE ${type} SET name = :name, propsJson = :propsJson WHERE key = :key`, {
        name: name.trim(),
        propsJson: JSON.stringify(props),
        key,
      });
      return;
    }
    await command(
      db(userId),
      `INSERT INTO ${type} SET key = :key, userId = :userId, sourceId = :sourceId, type = :type, name = :name, propsJson = :propsJson`,
      { key, userId, sourceId, type, name: name.trim(), propsJson: JSON.stringify(props ?? {}) }
    );
  }

  static async upsertRel(
    userId: string,
    sourceId: string,
    fromType: GraphEntityType,
    fromName: string,
    relType: GraphRelType,
    toType: GraphEntityType,
    toName: string
  ): Promise<void> {
    if (!REL_TYPES.has(relType)) throw new Error(`Invalid relationship type: ${relType}`);
    const fromKey = entityKey(userId, sourceId, fromType, fromName);
    const toKey = entityKey(userId, sourceId, toType, toName);
    await command(
      db(userId),
      `CREATE EDGE ${relType} FROM (SELECT FROM ${fromType} WHERE key = :fromKey) TO (SELECT FROM ${toType} WHERE key = :toKey)`,
      { fromKey, toKey },
      'sql'
    );
  }

  /** Removes everything one source contributed. Deleting a vertex also deletes its edges. */
  static async deleteSource(userId: string, sourceId: string): Promise<void> {
    for (const type of VERTEX_TYPES) {
      await command(db(userId), `DELETE FROM ${type} WHERE sourceId = :sourceId`, { sourceId });
    }
  }

  static async getEntity(
    userId: string,
    sourceIds: string[],
    type: GraphEntityType,
    name: string
  ): Promise<Record<string, unknown> | null> {
    const keys = entityKeys(userId, sourceIds, type, name);
    if (keys.length === 0) return null;
    const rows = await query<Record<string, unknown>>(
      db(userId),
      `SELECT FROM ${type} WHERE key IN [${keys.map((_, i) => `:k${i}`).join(', ')}]`,
      Object.fromEntries(keys.map((key, i) => [`k${i}`, key]))
    );
    if (rows.length === 0) return null;
    return Object.assign({}, ...rows.map(flattenEntity));
  }

  static async findRelated(
    userId: string,
    sourceIds: string[],
    type: GraphEntityType,
    name: string,
    relType?: GraphRelType,
    depth: number = 1
  ): Promise<Array<Record<string, unknown>>> {
    const keys = entityKeys(userId, sourceIds, type, name);
    if (keys.length === 0) return [];
    if (relType && !REL_TYPES.has(relType)) throw new Error(`Invalid relationship type: ${relType}`);
    const d = Math.min(2, Math.max(1, Math.floor(depth)));
    const rows = await query<Record<string, unknown>>(
      db(userId),
      `MATCH (a:${type})-[r${relType ? `:${relType}` : ''}*1..${d}]-(b) WHERE a.key IN $keys RETURN DISTINCT b, type(r[0]) AS rel LIMIT 50`,
      { keys },
      'cypher'
    );
    const related = new Map<string, Record<string, unknown>>();
    for (const rec of rows) {
      const node = flattenEntity((rec.b || rec) as Record<string, unknown>);
      const id = `${node.type}:${String(node.name).toLowerCase()}:${rec.rel}`;
      related.set(id, { ...related.get(id), ...node, relationship: rec.rel });
    }
    return [...related.values()];
  }
}

function flattenEntity(row: Record<string, unknown>): Record<string, unknown> {
  const props = parseMaybeJson<Record<string, unknown>>(row.propsJson, {});
  // Storage fields (key, userId, sourceId) stay out of what the model sees.
  return { ...props, type: row.type, name: row.name };
}
