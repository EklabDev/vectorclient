import type { AgentToolContext, AgentToolDefinition } from '../types';
import { ArcadeGraphService, GraphEntityType, GraphRelType } from '../../arcadeGraphService';

const ENTITY_TYPES: GraphEntityType[] = [
  'Organization',
  'Program',
  'Location',
  'Schedule',
  'Contact',
  'WebPage',
  'ChunkRef',
];

const REL_TYPES: GraphRelType[] = ['OFFERS', 'LOCATED_AT', 'HAS_SCHEDULE', 'HAS_CONTACT', 'MENTIONS'];

function asEntityType(value: unknown): GraphEntityType {
  const v = String(value ?? '');
  if (!ENTITY_TYPES.includes(v as GraphEntityType)) {
    throw new Error(`Invalid entity type. Allowed: ${ENTITY_TYPES.join(', ')}`);
  }
  return v as GraphEntityType;
}

/** Only published sources linked to this endpoint may be read. */
function linkedSources(ctx: AgentToolContext): string[] {
  return ctx.collections.map((c) => c.schemaId);
}

export const graphGetEntityTool: AgentToolDefinition = {
  name: 'graph_get_entity',
  description:
    'Look up a knowledge-graph entity and the programs, contacts, and pages connected to it. Related programs describe what an organization does.',
  parameters: {
    type: 'object',
    properties: {
      type: { type: 'string', enum: ENTITY_TYPES },
      name: { type: 'string', description: 'Entity name' },
    },
    required: ['type', 'name'],
  },
  async execute(args, ctx) {
    if (!ArcadeGraphService.isEnabled()) {
      return { entity: null, message: 'Graph database is not configured' };
    }
    const type = asEntityType(args.type);
    const name = String(args.name ?? '').trim();
    if (!name) throw new Error('name is required');
    const entity = await ArcadeGraphService.getEntity(ctx.userId, linkedSources(ctx), type, name);
    if (!entity) return { entity: null, related: [] };
    const related = await ArcadeGraphService.findRelated(ctx.userId, linkedSources(ctx), type, name);
    return {
      entity,
      related: related.map((item) => ({
        type: item.type,
        name: item.name,
        relationship: item.relationship,
      })),
    };
  },
};

export const graphRelatedTool: AgentToolDefinition = {
  name: 'graph_related',
  description: 'Find entities related to a given entity in the client knowledge graph (depth 1–2).',
  parameters: {
    type: 'object',
    properties: {
      type: { type: 'string', enum: ENTITY_TYPES },
      name: { type: 'string' },
      relationship: { type: 'string', enum: REL_TYPES, description: 'Optional relationship filter' },
      depth: { type: 'number', description: '1 or 2 (default 1)' },
    },
    required: ['type', 'name'],
  },
  async execute(args, ctx) {
    if (!ArcadeGraphService.isEnabled()) {
      return { related: [], message: 'Graph database is not configured' };
    }
    const type = asEntityType(args.type);
    const name = String(args.name ?? '').trim();
    if (!name) throw new Error('name is required');
    const rel =
      typeof args.relationship === 'string' && REL_TYPES.includes(args.relationship as GraphRelType)
        ? (args.relationship as GraphRelType)
        : undefined;
    const depth = typeof args.depth === 'number' ? args.depth : 1;
    const related = await ArcadeGraphService.findRelated(ctx.userId, linkedSources(ctx), type, name, rel, depth);
    return { related };
  },
};

export const graphTools: AgentToolDefinition[] = [graphGetEntityTool, graphRelatedTool];
