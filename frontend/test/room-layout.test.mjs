import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';
import {buildRoomLayout, footprint, checkRoomLayout, layoutSignature, layoutProblem, validPlacement} from '../src/room-layout.js';
import {footprintVertices, validOutline} from '../../shared/layout-geometry.js';
import {reviewedFootprint} from '../../shared/reviewed-footprints.js';
import {suggestionSignature, planningProblem, validateSuggestion} from '../../shared/layout-suggestions.js';

const outline = [{x: 0, y: 0}, {x: 1, y: 0}, {x: 1, y: .25}, {x: .25, y: .25}, {x: .25, y: 1}, {x: 0, y: 1}];
const entry = (patch = {}) => ({id: 'desk', name: 'Desk', observation: 'Right wall', sourcePhotoIds: ['p'], uncertainty: 'Estimated',
  placement: {x: .6, y: .1, width: .2, depth: .4, angle: 90, outline}, ...patch});
const review = (inventory = [entry()]) => ({analysisId: 'owned-analysis', inventory,
  audio: {transcript: 'Keep my desk', goals: ['Work'], retain: [], changes: [], priorities: [], measurements: []},
  geometry: {width: 6, depth: 4, confirmed: true, door: {x: 0, y: 3, width: 1, depth: 1, confirmed: true}}});

test('normalized photo footprints scale to a non-square room and rotation is applied exactly once', () => {
  const source = review();
  const result = buildRoomLayout(source), item = result.items[0];
  assert.deepEqual(result.room, {width: 6, depth: 4});
  assert.equal(item.x, 3.6); assert.equal(item.y, .4);
  assert.equal(item.width, 1.6); assert.equal(item.depth, 1.2);
  assert.deepEqual(footprint(item), {width: 1.2, depth: 1.6});
  assert.deepEqual(item.outline, outline);
  assert.equal(item.angle, 90); assert.equal(result.layout.photoPlacementCount, 1);
  assert.deepEqual(checkRoomLayout(result.items, result.room, result.layout.door), []);
});
test('measured sizes override photo estimates, and oversized pieces remain visible as conflicts without shrinking', () => {
  const source = review([entry({dimensions: {width: 9, depth: .8, confirmed: true}})]);
  const result = buildRoomLayout(source);
  assert.equal(result.items[0].width, 9); assert.equal(result.layout.estimatedSizeCount, 0);
  assert.ok(checkRoomLayout(result.items, result.room, result.layout.door).some(note => note.includes('beyond the room')));
});
test('room changes rescale unmeasured estimates while measured dimensions remain unchanged', () => {
  const item = entry(), source = review();
  assert.equal(reviewedFootprint(item, source.geometry).width, 1.6);
  assert.equal(reviewedFootprint(item, {...source.geometry, depth: 8}).width, 3.2);
  const measured = reviewedFootprint({...item, dimensions: {width: 2, depth: 1, confirmed: true}}, {...source.geometry, depth: 8});
  assert.deepEqual(measured, {width: 2, depth: 1, outline});
});
test('missing or unconfirmed dimensions block the build until the user confirms them', () => {
  const source = review([entry({placement: null})]);
  assert.throws(() => buildRoomLayout(source), /confirm the width and depth of Desk/);
  source.inventory[0].dimensions = {width: 1.37, depth: .56, confirmed: false};
  assert.throws(() => buildRoomLayout(source), /confirm the width and depth of Desk/);
  source.inventory[0].dimensions.confirmed = true;
  const result = buildRoomLayout(source);
  assert.equal(result.layout.photoPlacementCount, 0);
  assert.equal(result.layout.estimatedSizeCount, 0);
  assert.equal(result.items[0].width, 1.37);
  assert.equal(result.items[0].depth, .56);
  assert.equal(result.items[0].outline, undefined);
  assert.equal(checkRoomLayout(result.items, result.room, result.layout.door).length, 0);
});
test('an irregular photo outline rotates with the furniture and collision checks respect its recess', () => {
  const room = {width: 6, depth: 4};
  const sofa = {name: 'Sofa', x: 1, y: 1, width: 2, depth: 2, angle: 0, outline};
  const side = {name: 'Table', x: 2.3, y: 2, width: .5, depth: .5, angle: 0};
  assert.deepEqual(checkRoomLayout([sofa, side], room, side), ['Table overlaps the confirmed doorway area.']);
  assert.deepEqual(checkRoomLayout([sofa, side], room), []);
  assert.deepEqual(footprintVertices({...sofa, angle: 90})[2], [1.5, 2]);
  assert.match(checkRoomLayout([{...sofa, angle: 90}, side], room)[0], /Sofa overlaps table/);
  assert.equal(validOutline([outline[0], outline[2], outline[5], outline[1]]), false);
});
test('planning rejects legacy defaults or edited dimensions and retains the sourced outline', () => {
  const source = review();
  const draft = {...buildRoomLayout(source), review: source};
  const positions = [{id: 'desk', x: 1, y: 1, angle: 0}];
  assert.deepEqual(validateSuggestion(draft, positions)[0].outline, outline);
  assert.match(planningProblem({...draft, items: [{...draft.items[0], width: 1}]}), /width and depth of Desk/);
  assert.match(planningProblem({...draft, review: review([entry({placement: null})])}), /width and depth of Desk/);
});
test('bounds, rotated overlap, and a user-positioned doorway are checked deterministically', () => {
  const room = {width: 6, depth: 4}, door = {x: 5, y: 3, width: 1, depth: 1};
  const items = [{id: 'a', name: 'Desk', x: 5, y: 3, width: 2, depth: .8, angle: 90},
    {id: 'b', name: 'Chair', x: 5.2, y: 3.2, width: .5, depth: .5, angle: 0}];
  const warnings = checkRoomLayout(items, room, door);
  assert.ok(warnings.some(w => w.includes('overlaps chair')));
  assert.ok(warnings.some(w => w.includes('beyond the room')));
  assert.ok(warnings.some(w => w.includes('confirmed doorway')));
});
test('build requires valid confirmed room/door geometry and a named inventory', () => {
  for (const change of [r => {r.geometry.confirmed = false;}, r => {r.geometry.door.confirmed = false;},
    r => {r.geometry.width = 0;}, r => {r.geometry.door.x = 9;}, r => {r.inventory = [];},
    r => {r.inventory[0].name = '';}, r => {r.inventory[0].dimensions = {width: NaN, depth: 1};}]) {
    const source = review(); change(source);
    assert.ok(layoutProblem(source)); assert.throws(() => buildRoomLayout(source));
  }
});
test('starting layout and analysis inputs are independent snapshots for comparison and reset', () => {
  const source = review(), before = structuredClone(source), result = buildRoomLayout(source);
  result.items[0].x = 0; result.room.width = 8;
  assert.equal(result.layout.startingItems[0].x, 3.6);
  assert.equal(result.layout.startingRoom.width, 6);
  assert.deepEqual(source, before);
  const signature = layoutSignature(source); source.audio.transcript = 'Corrected words';
  assert.equal(layoutSignature(source), signature);
  source.inventory[0].name = 'Standing desk'; assert.notEqual(layoutSignature(source), signature);
});
test('starting layout signature changes when the analysis changes', () => {
  const source = review();
  assert.notEqual(layoutSignature(source), layoutSignature({...source, analysisId: 'different-analysis'}));
});
test('placement validation rejects non-finite geometry, overflow, zero-size and unsupported rotations', () => {
  for (const patch of [{x: NaN}, {width: 0}, {x: .9, width: .2}, {angle: 45}, {depth: -1}]) assert.ok(!validPlacement({...entry().placement, ...patch}));
});

// Exercise the actual API boundary in an isolated bundle, without Firebase or a
// browser login. Only the auth transport is substituted; parsing stays unchanged.
const bundle = await build({entryPoints: [fileURLToPath(new URL('../src/workspace-api.js', import.meta.url))],
  bundle: true, write: false, platform: 'node', format: 'esm', plugins: [{name: 'isolated-api-auth', setup(builder) {
    builder.onResolve({filter: /^\.\/auth\.jsx$/}, () => ({path: 'auth', namespace: 'fixture'}));
    builder.onLoad({filter: /.*/, namespace: 'fixture'}, () => ({contents: 'export async function apiRequest(){throw new Error("No transport in parser tests")}', loader: 'js'}));
  }}]});
const {readProject, readAnalysis, readSuggestion, readPlanVersion, createWorkspaceApi} = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
test('API parsing preserves placements, measured sizes, starting layout, and doorway through project round trip', () => {
  const source = review([entry({dimensions: {width: 2, depth: .7, confirmed: true}})]);
  const result = buildRoomLayout(source), project = readProject({id: 'p', name: 'My room', ...result, review: source});
  assert.deepEqual(project.items, result.items); assert.deepEqual(project.layout.startingItems, result.layout.startingItems);
  assert.deepEqual(project.layout.door, result.layout.door);
  assert.deepEqual(project.review.inventory[0].placement, source.inventory[0].placement);
  assert.deepEqual(project.review.inventory[0].dimensions, source.inventory[0].dimensions);
  const analysis = readAnalysis({id: 'a', status: 'completed', photo: {furniture: [entry()], uncertainties: []}, audio: source.audio});
  assert.deepEqual(analysis.photo.furniture[0].placement, entry().placement);
});
test('API boundary rejects corrupt placement and mismatched starting inventory', () => {
  const source = review(), result = buildRoomLayout(source);
  assert.throws(() => readAnalysis({id: 'a', status: 'completed', photo: {furniture: [entry({placement: {...entry().placement, x: .99}})], uncertainties: []}, audio: source.audio}));
  const project = {id: 'p', name: 'Room', ...result, review: source}; project.layout.startingItems[0].id = 'wrong-id';
  assert.throws(() => readProject(project));
});

test('suggestions preserve the original snapshot and immutable furniture attributes across the API boundary', () => {
  const source = review(), draft = {...buildRoomLayout(source), review: source};
  const plan = {id: 'plan', room: draft.room, items: [{...draft.items[0], x: 1, y: .5, angle: 0}],
    summary: 'Another arrangement', steps: [], goals: ['Work'], tradeoffs: [], unmetGoals: [], cautions: [], changes: [{itemId: 'desk', reason: 'More space.'}]};
  const result = readSuggestion(plan, draft);
  assert.equal(result.items[0].x, 1); assert.equal(result.beforeItems[0].x, 3.6);
  draft.items[0].x = 2; assert.equal(result.beforeItems[0].x, 3.6);
  assert.notEqual(result.sourceSignature, JSON.stringify({room: draft.room, items: draft.items, review: draft.review}));
  for (const mutate of [p => {p.items[0].width = .01;}, p => {p.items[0].name = 'Added item';}, p => {delete p.items[0].outline;},
    p => {p.items[0].x = 0; p.items[0].y = 3;}, p => {p.room = {width: 8, depth: 4};}, p => {p.changes[0].itemId = 'unknown';}]) {
    const invalid = structuredClone(plan); mutate(invalid); assert.throws(() => readSuggestion(invalid, draft));
  }
});

test('plan version parsing preserves manual and suggested snapshots while rejecting mismatched provenance', () => {
  const source = review(), layout = buildRoomLayout(source);
  const value = {id: 'version-one', number: 1, label: 'Work corner', createdAt: new Date().toISOString(),
    project: {name: 'My room', ...layout, review: source}, analysisId: source.analysisId, source: 'manual',
    recommendation: null, editedSinceSuggestion: false, validation: {warnings: [], warningCount: 0, doorwayChecked: true}, requestFingerprint: 'server-only'};
  const manual = readPlanVersion(value, 'project-one');
  assert.equal(manual.project.id, 'project-one'); assert.equal(Object.hasOwn(manual, 'requestFingerprint'), false);
  value.source = 'suggestion'; value.project.recommendationId = 'suggestion-one';
  value.recommendation = {id: 'suggestion-one', room: layout.room, items: layout.items, summary: 'Clearer space.',
    goals: ['Work'], changes: [{itemId: 'desk', reason: 'Near the wall.'}], steps: ['Move desk.'], tradeoffs: [], unmetGoals: [], cautions: []};
  const suggested = readPlanVersion(value, 'project-one');
  assert.deepEqual(suggested.recommendation.items, layout.items);
  for (const change of [v => {v.analysisId = 'other';}, v => {v.recommendation.id = 'other';},
    v => {v.recommendation.changes = [null];}, v => {v.project.items.push(v.project.items[0]);},
    v => {v.validation.warningCount = -1;}, v => {v.source = 'manual';}, v => {v.recommendation = null;}]) {
    const invalid = structuredClone(value); change(invalid); assert.throws(() => readPlanVersion(invalid, 'project-one'));
  }
});
test('version API encodes scoped URLs, sends only the draft and rejects a different returned version', async () => {
  const source = review(), layout = buildRoomLayout(source), calls = [];
  const project = {id: 'project-one', name: 'My room', ...layout, review: source};
  const version = {id: 'request-one', number: 1, label: 'Layout', createdAt: new Date().toISOString(), project,
    analysisId: source.analysisId, source: 'manual', recommendation: null, editedSinceSuggestion: false,
    validation: {warnings: [], warningCount: 0, doorwayChecked: true}};
  const api = createWorkspaceApi(async (path, options) => {calls.push({path, options}); return {project, version};});
  const draft = {...layout, review: source};
  await api.saveVersion(project.id, 'request-one', 'Layout', draft);
  assert.equal(calls[0].path, '/api/projects/project-one/plans');
  assert.deepEqual(JSON.parse(calls[0].options.body), {requestId: 'request-one', label: 'Layout', project: {name: 'Plan version', ...draft}});
  await assert.rejects(api.getVersion(project.id, 'wrong-id'));
  assert.equal(calls.at(-1).path, '/api/projects/project-one/plans/wrong-id');
});

test('linked explanations survive suggestion and saved-version parsing without inventing or losing requirement links', () => {
  const source = review(), draft = {...buildRoomLayout(source), review: source};
  const plan = {id: 'linked-plan', room: draft.room, items: draft.items.map(item => ({...item, x: 1, y: .5, angle: 0})),
    summary: 'A place to work.', goals: ['Work'], steps: ['Move the desk.'], tradeoffs: [], unmetGoals: [], cautions: [],
    requirements: [{id: 'goals-0', statement: 'Work', sourcePaths: ['review.audio.goals[0]']}],
    changes: [{itemId: 'desk', reason: 'This desk position supports your work goal.', requirementIds: ['goals-0']}]};
  const parsed = readSuggestion(plan, draft);
  assert.deepEqual(parsed.requirements, plan.requirements);
  assert.deepEqual(parsed.changes, plan.changes);
  const version = {id: 'version', number: 1, label: 'Work', createdAt: new Date().toISOString(),
    project: {id: 'project', name: 'My room', ...draft, items: plan.items, recommendationId: plan.id}, analysisId: source.analysisId,
    source: 'suggestion', recommendation: plan, editedSinceSuggestion: false, validation: {warnings: [], warningCount: 0, doorwayChecked: true}};
  const saved = readPlanVersion(version, 'project');
  assert.deepEqual(saved.recommendation.requirements, plan.requirements);
  assert.deepEqual(saved.recommendation.changes, plan.changes);
  for (const mutate of [
    value => {value.changes[0].requirementIds = ['invented'];},
    value => {value.changes[0].requirementIds = ['goals-0', 'goals-0'];},
    value => {delete value.requirements;}, value => {delete value.changes[0].requirementIds;},
    value => {value.requirements.push(value.requirements[0]);},
    value => {value.requirements[0].statement = '';},
    value => {value.requirements[0].sourcePaths = [];},
  ]) {
    const broken = structuredClone(plan); mutate(broken);
    assert.throws(() => readSuggestion(broken, draft));
    assert.throws(() => readPlanVersion({...version, recommendation: broken}, 'project'));
  }
  parsed.requirements[0].sourcePaths.push('mutated'); parsed.changes[0].requirementIds.push('mutated');
  assert.deepEqual(plan.requirements[0].sourcePaths, ['review.audio.goals[0]']);
  assert.deepEqual(plan.changes[0].requirementIds, ['goals-0']);
  const longStatement = 'Desk: ' + 'x'.repeat(1000);
  plan.requirements.push({id: 'observation-0', statement: longStatement, sourcePaths: ['review.inventory[0].observation']});
  plan.unmetGoals = [longStatement];
  assert.deepEqual(readSuggestion(plan, draft).unmetGoals, [longStatement]);
  assert.deepEqual(readPlanVersion({...version, recommendation: plan}, 'project').recommendation.unmetGoals, [longStatement]);
});

test('round shape replaces a stretched photo outline and survives save, planning and reload', () => {
  const diamond = [{x:.5,y:0},{x:1,y:.5},{x:.5,y:1},{x:0,y:.5}];
  const table = entry({name:'Round Side Table', placement:{x:.2,y:.3,width:.14,depth:.33,angle:0,outline:diamond}});
  const legacy = review([table]);
  const stored = {id:'p', name:'Window desk', review:legacy, ...buildRoomLayout(legacy)};
  assert.deepEqual(readProject(stored).items[0].outline,diamond);
  const corrected = review([{...table,shape:'round'}]);
  const draft = readProject({...stored,review:corrected,...buildRoomLayout(corrected)});
  assert.deepEqual([draft.items[0].shape,draft.items[0].width,draft.items[0].depth],['round',.84,.84]);
  assert.equal(draft.items[0].outline,undefined);
  assert.equal(planningProblem(draft),'');
  assert.equal(validateSuggestion(draft,[{id:'desk',x:1,y:1,angle:90}])[0].shape,'round');
  assert.deepEqual(reviewedFootprint({...table,shape:'round',diameter:.65},corrected.geometry),{shape:'round',width:.65,depth:.65});
  assert.equal(reviewedFootprint({...table,shape:'rectangle'},corrected.geometry).outline,undefined);
  assert.throws(()=>readProject({...draft,items:[{...draft.items[0],depth:1}]}));
});

test('clearance checks use a circular edge for other furniture and the doorway', () => {
  const room = {width:6,depth:5};
  const table = {x:1,y:1,name:'Table',width:1,depth:1,angle:0,shape:'round'};
  const corner = {x:1,y:1,width:.1,depth:.1};
  assert.deepEqual(checkRoomLayout([table],room,corner),[]);
  assert.equal(checkRoomLayout([table],room,{...corner,x:1.45}).length,1);
  assert.equal(checkRoomLayout([table,{...table,x:2}],room).length,0);
  assert.equal(checkRoomLayout([table,{...table,x:1.9}],room).length,1);
});

test('two tables can have different outlines across build, read and planning', () => {
  const crescent = [{x:0,y:.2},{x:.4,y:0},{x:1,y:.2},{x:1,y:.8},{x:.6,y:.52},{x:.2,y:1},{x:0,y:.8}];
  const first = entry({name:'Table',id:'first',shape:'round'});
  const second = entry({name:'Table',id:'second',customFootprint:{width:1.4,depth:.85,outline:crescent}});
  const source = review([first,second]);
  const draft = readProject({id:'p',name:'Tables',review:source,...buildRoomLayout(source)});
  assert.equal(draft.items[0].shape,'round');
  assert.deepEqual(draft.items[1].outline,crescent);
  assert.deepEqual(draft.review.inventory[1].customFootprint,second.customFootprint);
  assert.equal(planningProblem(draft),'');
  const planned = validateSuggestion(draft,[{id:'first',x:0,y:0,angle:0},{id:'second',x:3,y:1,angle:90}]);
  assert.deepEqual(planned[1].outline,crescent);
  const invalid = structuredClone(draft);
  invalid.review.inventory[1].customFootprint.outline = [{x:0,y:0},{x:1,y:1},{x:0,y:1},{x:1,y:0}];
  assert.throws(()=>readProject(invalid));
});

test('height preserves the suggestion, category changes invalidate it, and both preserve the contour', async () => {
  const {furnitureModel}=await import('../src/furniture-model.js');
  const {Box3,Vector3,Raycaster}=await import('three');
  const r=review(), draft={...buildRoomLayout(r),review:r};
  const original=draft.items[0], prop={...original,height:1.04,furnitureStyle:'table'};
  assert.equal(suggestionSignature(draft),suggestionSignature({...draft,items:[{...original,height:1.04}]}));
  assert.notEqual(suggestionSignature(draft),suggestionSignature({...draft,items:[prop]}));
  const group=furnitureModel(prop);
  group.updateMatrixWorld(true);
  const bounds=new Box3().setFromObject(group);
  const approx=(a,b)=>assert.ok(Math.abs(a-b)<.0001);
  approx(bounds.min.x,prop.x);approx(bounds.min.z,prop.y);
  approx(bounds.max.y,prop.height);
  approx(bounds.max.x-prop.x,prop.depth);approx(bounds.max.z-prop.y,prop.width);
  // At 90 degrees the cutout lies toward the lower left of the room-axis box.
  const hit=(x,z)=>new Raycaster(new Vector3(prop.x+x*prop.depth,3,prop.y+z*prop.width),new Vector3(0,-1,0)).intersectObject(group,true).length;
  assert.equal(hit(.2,.8),0);assert.ok(hit(.9,.8)>0);
  const circle=furnitureModel({...prop,shape:'round',outline:undefined,width:1,depth:1,angle:0});
  circle.updateMatrixWorld(true);
  const down=(x,z)=>new Raycaster(new Vector3(prop.x+x,3,prop.y+z),new Vector3(0,-1,0)).intersectObject(circle,true).length;
  assert.equal(down(.04,.04),0);assert.ok(down(.5,.5)>0);
});

test('recorded wall offsets override the photo and survive planning and persistence', async () => {
  const {fitSuggestedLayout} = await import('../../backend/src/services/fit-suggested-layout.js');
  const {projectSchema} = await import('../../backend/src/schemas.js');
  const anchor = {x:0, y:.32, angle:90, source:'measured'};
  const source = review([entry({anchor,fixed:true}), entry({id:'seat',name:'Seat',placement:null,dimensions:{width:.45,depth:.45,confirmed:true}})]);
  const built = buildRoomLayout(source);
  const draft = {...built,review:source,name:'Study'};
  assert.equal(built.layout.photoPlacementCount,0);
  assert.ok(projectSchema.safeParse(draft).success);
  const original = structuredClone(draft);
  const conflict = draft.items.map(item=>({...item,x:0,y:.32,angle:0}));
  assert.throws(()=>validateSuggestion(draft,conflict), /fixed furniture/);
  const fitted = fitSuggestedLayout(draft,conflict);
  assert.deepEqual(fitted[0],draft.items[0]);
  assert.deepEqual(checkRoomLayout(fitted,draft.room,source.geometry.door),[]);
  assert.deepEqual(draft,original);
  assert.equal(projectSchema.safeParse({...draft,items:conflict}).success,false);
  assert.equal(projectSchema.safeParse({...draft,layout:{...built.layout,startingItems:conflict}}).success,false);
  source.inventory[0].anchor.x = 5.99;
  assert.match(layoutProblem(source),/crosses a wall/);
});

test('fixed doorway conflict is surfaced before planning and movable measurements retain the starting pose', () => {
  const anchor = {x:0,y:3,angle:0,source:'placed'};
  const source = review([entry({anchor,fixed:true,placement:null,dimensions:{width:1,depth:1,confirmed:true}})]);
  const result = buildRoomLayout(source);
  assert.match(planningProblem({...result,review:source}),/doorway/);
  delete source.inventory[0].fixed;
  const moved = validateSuggestion({...result,review:source},[{id:'desk',x:2,y:0,angle:90}]);
  assert.equal(moved[0].x,2);
  assert.equal(result.layout.startingItems[0].x,0);
});

test('two agreeing views supply an editable estimated size independently of position', async () => {
  const {corroboratedSize} = await import('../../shared/photo-evidence.js');
  const chair = entry({sourcePhotoIds:['one','two','three'],placement:null});
  const views = [{photoId:'one',width:.10,depth:.12},{photoId:'two',width:.11,depth:.12},{photoId:'three',width:.4,depth:.5}];
  chair.sizeEstimate = corroboratedSize(chair,views);
  assert.deepEqual(chair.sizeEstimate.sourcePhotoIds,['one','two']);
  const built = buildRoomLayout(review([chair]));
  assert.deepEqual([built.items[0].width,built.items[0].depth],[.63,.48]);
  assert.equal(built.layout.photoPlacementCount,0);
  assert.equal(built.layout.estimatedSizeCount,1);
  chair.dimensions = {width:1.10,depth:.82,confirmed:true};
  assert.equal(buildRoomLayout(review([chair])).items[0].width,1.10);
  assert.equal(corroboratedSize(chair,[views[0],views[0]]),null);
  assert.equal(corroboratedSize(chair,[views[0],views[2]]),null);
  assert.equal(corroboratedSize(chair,[views[0],{...views[0],photoId:'outside'}]),null);
  assert.equal(corroboratedSize(chair,[.1,.12,.14].map((width,i)=>({...views[i],width,depth:width}))),null);
});

test('automatic fixture retention distinguishes a built-in wardrobe from adjacent furniture', async () => {
  const {detectedFixture} = await import('../../shared/photo-evidence.js');
  const {fitSuggestedLayout} = await import('../../backend/src/services/fit-suggested-layout.js');
  const wardrobe = entry({id:'wardrobe',name:'Wardrobe',observation:'Tall built-in dark wood wardrobe cabinet integrated next to the bathroom door.'});
  const bed = entry({id:'bed',name:'Bed',observation:'Bed with headboard flanked by built-in cabinetry.',placement:{x:0,y:0,width:.15,depth:.15,angle:0}});
  assert.equal(detectedFixture(bed),false);
  assert.equal(detectedFixture({...wardrobe,observation:'Possibly a built-in wardrobe.'}),false);
  const source = review([wardrobe,bed]), built = buildRoomLayout(source), draft = {...built,review:source};
  const target = built.items.map(item=>item.id==='wardrobe' ? {...item,x:1,y:1} : item);
  assert.deepEqual(fitSuggestedLayout(draft,target)[0],built.items[0]);
  wardrobe.allowRelocation = true;
  assert.equal(fitSuggestedLayout(draft,target)[0].x,1);
});

test('legacy seating faces usable targets and a chosen front survives a project round trip', async () => {
  const {furnitureFacing,seatingSizeNotes,seatingAccessNotes}=await import('../../shared/furniture-facing.js');
  const {projectSchema}=await import('../../backend/src/schemas.js');
  const room={width:6,depth:5};
  const sofa={id:'sofa',name:'Green Sofa',width:2.2,depth:1.98,x:.2,y:1.6,angle:90,color:'#798577'};
  const chair={...sofa,id:'chair',name:'Desk Chair',x:2.52,y:1.25,width:.96,depth:2.2,angle:0};
  const desk={...chair,id:'desk',name:'Writing Desk',width:2.1,depth:1.08,x:1.95,y:.1};
  const table={...desk,id:'table',name:'Wooden Coffee Table',x:2.4,y:3.45,width:1.14,depth:1.3};
  const items=[sofa,chair,desk,table];
  assert.equal(furnitureFacing(sofa,items,room).direction,'right');
  assert.equal(furnitureFacing(chair,items,room).direction,'top');
  assert.match(seatingAccessNotes(items,room).join(' '),/Desk Chair/);
  assert.equal(seatingSizeNotes(items,[{id:'chair'},{id:'sofa',dimensions:{confirmed:true}}]).length,1);
  const project={name:'Study',items:[{...sofa,facing:'bottom'},chair,desk,table],room,review:null};
  const parsed=projectSchema.parse(project);
  const saved=readProject({...parsed,id:'saved'}).items[0];
  assert.deepEqual(furnitureFacing(saved,items,room),{direction:'bottom',source:'chosen'});
});

test('the rendered back of a rotated sofa is opposite its front for all four choices',async()=>{
  const {furnitureModel}=await import('../src/furniture-model.js');
  const {Vector3,Raycaster}=await import('three');
  const sofa={id:'s',name:'Sofa',width:2,depth:1,x:1,y:1,angle:90,color:'#798577'};
  for(const [direction,dx,dz] of [['right',1,0],['left',-1,0],['top',0,-1],['bottom',0,1]]) {
    const model=furnitureModel(sofa,direction);
    model.updateMatrixWorld(true);
    const surface=sign=>new Raycaster(new Vector3(1.5+.02*dz+sign*dx*.46,3,2+.04*dx+sign*dz*.92),new Vector3(0,-1,0)).intersectObject(model,true)[0].point.y;
    assert.ok(surface(-1)>surface(1)+.2,direction);
  }
});

test('fitting a new layout leaves access in front of seating where a nearby placement permits it',async()=>{
  const {fitSuggestedLayout}=await import('../../backend/src/services/fit-suggested-layout.js');
  const {seatingAccessNotes}=await import('../../shared/furniture-facing.js');
  const source=review([
    entry({id:'sofa',name:'Sofa',dimensions:{width:2,depth:.8,confirmed:true},placement:null,anchor:{x:1,y:0,angle:0,source:'measured'},fixed:true}),
    entry({id:'coffee',name:'Coffee Table',dimensions:{width:.8,depth:.5,confirmed:true},placement:null})
  ]);
  const draft={...buildRoomLayout(source),review:source};
  const proposed=draft.items.map(i=>i.id==='coffee'?{...i,x:1.6,y:.82}:i);
  assert.equal(seatingAccessNotes(proposed,draft.room).length,1);
  const fitted=fitSuggestedLayout(draft,proposed);
  assert.deepEqual(seatingAccessNotes(fitted,draft.room),[]);
  assert.deepEqual(fitted[0],draft.items[0]);
});

test('a diagonal facing request rotates the footprint toward the specified TV and survives apply and reload',async()=>{
  const {fitSuggestedLayout}=await import('../../backend/src/services/fit-suggested-layout.js');
  const {bearingOf,furnitureFacing,targetBearing}=await import('../../shared/furniture-facing.js');
  const {footprintsOverlap}=await import('../../shared/layout-geometry.js');
  const {projectSchema}=await import('../../backend/src/schemas.js');
  const source=review([['seat','Sofa',1.6,.65],['tv','Television',.9,.25],['table','Coffee table',.7,.45]].map(
    ([id,name,width,depth])=>entry({id,name,placement:null,dimensions:{width,depth,confirmed:true}})));
  source.audio.goals=['Face the sofa toward the television'];
  const draft={...buildRoomLayout(source),review:source};
  const positions=[{x:1,y:1,faceTargetId:'tv'},{x:4.4,y:2.7},{x:.2,y:.4}];
  const fitted=fitSuggestedLayout(draft,draft.items.map((item,index)=>({...item,...positions[index]})));
  const [seat,tv]=fitted;
  assert.ok(seat.angle%90);
  const front=furnitureFacing(seat,fitted,draft.room);
  assert.equal(front.source,'requested target');
  assert.ok(Math.abs(bearingOf(front.direction)-targetBearing(seat,tv))<=1);
  assert.deepEqual(checkRoomLayout(fitted,draft.room,draft.layout.door),[]);
  assert.deepEqual(validateSuggestion(draft,fitted),fitted);
  const saved=projectSchema.parse({name:'TV room',...draft,items:fitted});
  assert.deepEqual(readProject({...saved,id:'p'}).items,fitted);
  assert.throws(()=>validateSuggestion(draft,fitted.map(i=>({...i,faceTargetId:'unknown'}))));
  const bar={x:0,y:0,width:2,depth:.2,angle:45};
  assert.equal(footprintsOverlap(bar,{x:0,y:1.35,width:.1,depth:.1}),false);
  assert.equal(footprintsOverlap(bar,{x:.7,y:.7,width:.1,depth:.1}),true);
});

test('a visible photo front takes precedence over a nearby table and follows the mesh rotation',async()=>{
  const {furnitureFacing}=await import('../../shared/furniture-facing.js');
  const {furnitureModel}=await import('../src/furniture-model.js');
  const {Raycaster,Vector3}=await import('three');
  const source=review([entry({id:'s',name:'Armchair',placement:{x:.3,y:.3,width:.2,depth:.2,angle:90},
    photoFront:{direction:'top',cue:'Seat opens away from the backrest',sourcePhotoIds:['p']}})]);
  const draft=buildRoomLayout(source);
  const [chair]=draft.items;
  assert.deepEqual(furnitureFacing(chair,[chair],draft.room),{direction:'top',source:'photo estimate'});
  const rotated={...chair,angle:135};
  const front=furnitureFacing(rotated,[rotated],draft.room);
  assert.deepEqual(front,{direction:'45°',source:'photo estimate'});
  const model=furnitureModel(rotated,front.direction);
  model.updateMatrixWorld(true);
  const box=footprint(rotated);
  const height=sign=>new Raycaster(new Vector3(rotated.x+box.width/2+sign*.44*chair.width/Math.SQRT2,3,
    rotated.y+box.depth/2-sign*.44*chair.width/Math.SQRT2),new Vector3(0,-1,0)).intersectObject(model,true)[0]?.point.y;
  // The backrest and seat front map to opposite ends of the same saved footprint.
  assert.ok(height(-1)>height(1)+.15);
});

test('a tight seating group can face its table while retaining the window desk, bookshelf and entry',async()=>{
  const {fitSuggestedLayout}=await import('../../backend/src/services/fit-suggested-layout.js');
  const {bearingOf,furnitureFacing,targetBearing,seatingAccessNotes}=await import('../../shared/furniture-facing.js');
  const specs=[
    ['s','Sofa',2.2,1.98,.2,1.5,90],['t','Coffee table',1.14,1.3,2.4,3.45,0],
    ['a','Armchair',1.02,1.1,4.5,3.4,0],['b','Bookshelf',2.6,.78,5.1,.5,90],
    ['d','Desk',2.1,1.08,2,.1,0],['c','Desk chair',.96,2.2,2.58,1.25,0],
    ['side','Round side table',.84,.84,3.66,2.84,0],['lamp','Floor lamp',.48,.5,.2,.2,0]
  ];
  const source=review(specs.map(([id,name,width,depth,x,y,angle])=>entry({id,name,placement:null,
    dimensions:{width,depth,confirmed:true},anchor:{x,y,angle,source:'placed'},
    ...(id==='b'||id==='d'?{fixed:true}:{}),...(id==='side'?{shape:'round'}:{})})));
  source.geometry={width:6,depth:5,confirmed:true,door:{x:0,y:4.1,width:.9,depth:.9,confirmed:true},windows:[{wall:'top',offset:2,length:2}]};
  const draft={...buildRoomLayout(source),review:source};
  const proposed=draft.items.map(item=>item.id==='s'?{...item,faceTargetId:'t'}:item);
  const result=fitSuggestedLayout(draft,proposed);
  assert.deepEqual(checkRoomLayout(result,draft.room,source.geometry.door),[]);
  assert.deepEqual(seatingAccessNotes(result,draft.room),[]);
  const [seat,table]=result;
  assert.ok(Math.abs(bearingOf(furnitureFacing(seat,result,draft.room).direction)-targetBearing(seat,table))<=2);
  for(const id of ['b','d']) assert.deepEqual(result.find(i=>i.id===id),draft.items.find(i=>i.id===id));
});

test('rug layering preserves solid, doorway and boundary conflicts',()=>{
  const room={width:5,depth:4},door={x:0,y:3,width:1,depth:1};
  const rug={id:'woven',name:'Floor covering',furnitureStyle:'rug',x:1,y:1,width:2,depth:1.4,angle:0};
  const table={id:'coffee',name:'Coffee table',x:1.4,y:1.1,width:1,depth:1,shape:'round',angle:0};
  assert.deepEqual(checkRoomLayout([rug,table],room,door),[]);
  assert.equal(checkRoomLayout([table,{...table,id:'other'}],room,door).length,1);
  assert.equal(checkRoomLayout([{...rug,x:0,y:3}],room,door).length,2);
});

test('desk access checks the walking route, swept pull-out and decision-sensitive dimensions',async()=>{
  const {inspectDesk}=await import('../../shared/desk-access.js');
  const room={width:5,depth:4},door={x:0,y:3,width:1,depth:1};
  const desk={id:'desk',name:'Desk',x:2,y:.2,width:1.6,depth:.7,angle:0};
  const chair={id:'chair',name:'Desk chair',x:2.5,y:1,width:.55,depth:.55,angle:0,facing:'top'};
  const furniture=[desk,chair],inspect=(extra,inventory=[{id:'chair'}])=>inspectDesk([...furniture,...extra],room,door,inventory,desk.id);
  const rug={id:'rug',name:'Rug',angle:0,x:1.5,y:.85,width:2,depth:1.6};
  assert.equal(inspect([rug]).usable,true);
  assert.equal(inspect([rug]).question,undefined);
  const divider={id:'divider',name:'Divider',angle:0,x:0,y:2.6,width:5,depth:.15};
  assert.equal(inspect([divider]).route,false);
  assert.equal(inspect([divider]).pull,true);
  assert.equal(inspect([divider]).question,undefined);
  const credenza={id:'cab',name:'Credenza',angle:0,x:2.4,y:1.95,width:.8,depth:.15};
  const blocked=inspect([credenza]);
  assert.equal(blocked.route,true);assert.equal(blocked.blocker,'Credenza');
  assert.equal(blocked.question.axis,'depth');
  assert.equal(inspect([credenza],[{id:'chair',measuredAxes:{depth:.55}}]).question,undefined);
  assert.equal(inspectDesk([desk],room,door,[],desk.id).status,'no-chair');
  assert.equal(inspectDesk(furniture,room,null,[],desk.id).status,'unknown');
  const measured=reviewedFootprint({...entry(),measuredAxes:{depth:.48}},room);
  assert.equal(measured.depth,.48);assert.equal(measured.width,1.6);
});

test('a suggestion can repair a blocked chair without moving fixed furniture or shrinking its size',async()=>{
  const {fitSuggestedLayout}=await import('../../backend/src/services/fit-suggested-layout.js');
  const {checkDesk}=await import('../../shared/desk-access.js');
  const pieces=[
    {id:'desk',name:'Desk',x:2,y:.2,width:1.6,depth:.7},
    {id:'chair',name:'Desk chair',x:2.5,y:1,width:.55,depth:.55},
    {id:'cab',name:'Credenza',x:2.4,y:1.95,width:.8,depth:.15},
  ].map(item=>({...item,angle:0,color:'#536855'}));
  const source=review(pieces.map(i=>entry({id:i.id,name:i.name,placement:null,dimensions:{width:i.width,depth:i.depth,confirmed:true},
    ...(i.id!=='chair'?{fixed:true,anchor:{x:i.x,y:i.y,angle:0,source:'measured'}}:{})})));
  const room={width:6,depth:4},door=source.geometry.door;
  assert.equal(checkDesk(pieces,room,door,'desk').usable,false);
  const fitted=fitSuggestedLayout({items:pieces,room,review:source},pieces);
  assert.equal(checkDesk(fitted,room,door,'desk').usable,true);
  assert.deepEqual(fitted[0],pieces[0]);assert.deepEqual(fitted[2],pieces[2]);
  assert.equal(fitted[1].width,pieces[1].width);assert.equal(fitted[1].depth,pieces[1].depth);
});
