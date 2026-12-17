import { describe, expect, test } from 'bun:test';
import { isWithin, movesPart, partOf, type GraphNode } from './object-selection';

/** A test node; children are registered on their parent. */
function node(name: string, parent: GraphNode | null = null): GraphNode & { name: string } {
  const children: GraphNode[] = [];
  const created = { name, parent, getChildren: () => children };
  if (parent) parent.getChildren().push(created);
  return created;
}

// __root__ → Sketchfab_model → { Lamp → { Bulb }, Switch → { Lever }, Armature → Bone_TN }
const root = node('__root__');
const wrapper = node('Sketchfab_model', root);
const lamp = node('Lamp', wrapper);
const bulb = node('Bulb', lamp);
const switchPart = node('Switch', wrapper);
const lever = node('Lever', switchPart);
const armature = node('Armature', wrapper);
const boneNode = node('Bone_TN', armature);

describe('partOf', () => {
  test('skips wrapper nodes with a single child', () => {
    expect(partOf(bulb)).toBe(lamp);
    expect(partOf(lever)).toBe(switchPart);
    expect(partOf(lamp)).toBe(lamp);
  });

  test('a node above the parts belongs to the whole model', () => {
    expect(partOf(wrapper)).toBe(root);
    expect(partOf(root)).toBe(root);
  });

  test('a model with one chain is one part', () => {
    const top = node('top');
    const only = node('only', top);
    const leaf = node('leaf', only);
    expect(partOf(leaf)).toBe(top);
  });

  test('parts directly under the root', () => {
    const top = node('top');
    const a = node('a', top);
    node('b', top);
    const aChild = node('aChild', a);
    expect(partOf(aChild)).toBe(a);
  });

  test('a bone counts as its linked transform node', () => {
    const bone = { parent: null, getChildren: () => [], getTransformNode: () => boneNode };
    expect(partOf(bone)).toBe(armature);
  });
});

describe('isWithin and movesPart', () => {
  test('a node lies within itself and its ancestors', () => {
    expect(isWithin(bulb, lamp)).toBe(true);
    expect(isWithin(lamp, lamp)).toBe(true);
    expect(isWithin(lever, lamp)).toBe(false);
  });

  test('an animation moves a part if one of its targets lies in it', () => {
    expect(movesPart([lever, bulb], lamp)).toBe(true);
    expect(movesPart([lever], lamp)).toBe(false);
    expect(movesPart([], lamp)).toBe(false);
  });

  test('an animation of the whole model does not belong to one part', () => {
    expect(movesPart([wrapper], lamp)).toBe(false);
  });

  test('joints of a skeleton that deforms the part count as part of it', () => {
    // Character → { Body (skinned), Hips → Spine }
    const character = node('Character');
    const body = node('Body', character);
    const hips = node('Hips', character);
    const spine = node('Spine', hips);
    expect(movesPart([spine], body)).toBe(false);
    expect(movesPart([spine], body, new Set([hips, spine]))).toBe(true);
    const bone = { parent: null, getChildren: () => [], getTransformNode: () => spine };
    expect(movesPart([bone], body, new Set([spine]))).toBe(true);
  });
});
