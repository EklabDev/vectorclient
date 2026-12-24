import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetArcadeFetch, setArcadeFetch } from '../arcade/client';
import { ArcadeGraphService } from './arcadeGraphService';

vi.mock('../arcade/bootstrap', () => ({ bootstrapKnowledgeDb: vi.fn(async () => 'kbtest') }));

type Sent = { command: string; params: Record<string, unknown> };

describe('ArcadeGraphService source scoping', () => {
  let sent: Sent[];
  let rows: Record<string, unknown>[];

  beforeEach(() => {
    sent = [];
    rows = [];
    setArcadeFetch(async (_url, init) => {
      sent.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ result: rows }), { status: 200 });
    });
  });
  afterEach(() => resetArcadeFetch());

  it('reads only the sources it is given', async () => {
    await ArcadeGraphService.getEntity('u', ['a', 'b'], 'Program', 'Robotics');
    await ArcadeGraphService.findRelated('u', ['a'], 'Program', 'Robotics');
    expect(sent[0].params).toEqual({ k0: 'u:a:Program:robotics', k1: 'u:b:Program:robotics' });
    expect(sent[1].params).toEqual({ keys: ['u:a:Program:robotics'] });
  });

  it('reads nothing when no source is linked', async () => {
    expect(await ArcadeGraphService.getEntity('u', [], 'Program', 'Robotics')).toBeNull();
    expect(await ArcadeGraphService.findRelated('u', [], 'Program', 'Robotics')).toEqual([]);
    expect(sent).toEqual([]);
  });

  it('does not expose storage fields', async () => {
    rows = [{ key: 'k', userId: 'u', sourceId: 'a', type: 'Program', name: 'Robotics', propsJson: '{"age":"8"}' }];
    expect(await ArcadeGraphService.getEntity('u', ['a'], 'Program', 'Robotics')).toEqual({
      type: 'Program',
      name: 'Robotics',
      age: '8',
    });
  });

  it('keeps stored details when only checking that an entity exists', async () => {
    rows = [{ name: 'Robotics' }];
    await ArcadeGraphService.upsertEntity('u', 'a', 'Program', 'Robotics');
    expect(sent).toHaveLength(1);
    expect(sent[0].command).toMatch(/^SELECT/);
  });
});
