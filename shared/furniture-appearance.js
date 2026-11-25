// Display metadata is optional on older rooms and independent of floor-plan inference.
export const furnitureStyles = {
  screen: ['Television', .85], table: ['Table', .74], desk: ['Desk', .75], sofa: ['Sofa', .85], armchair: ['Armchair', .85],
  chair: ['Chair', .88], shelf: ['Shelving', 1.6], cabinet: ['Cabinet', .9], bed: ['Bed', .72],
  stool: ['Stool or ottoman', .45], lamp: ['Standing lamp', 1.45], rug: ['Rug', .02], outline: ['Plain outline', .6],
};
const nameStyles = [
  [/\b(tv|television)\b(?!\s*(stand|unit|console|cabinet))/i,'screen'],
  [/armchair|arm chair|recliner/i, 'armchair'], [/sofa|sectional|couch|loveseat/i,'sofa'],
  [/chair/i,'chair'], [/stool|ottoman|pouf|bench/i,'stool'], [/lamp/i,'lamp'], [/rug|carpet/i,'rug'],
  [/shel(f|ves|ving)|bookcase/i,'shelf'], [/cabinet|credenza|wardrobe|dresser|sideboard/i,'cabinet'],
  [/desk/i,'desk'], [/table|nightstand/i,'table'], [/\bbed\b|bedframe/i,'bed'],
];
export function appearance(item) {
  const style = item.furnitureStyle ?? nameStyles.find(([pattern]) => pattern.test(item.name))?.[1] ?? 'outline';
  return {style, height: item.height ?? furnitureStyles[style][1]};
}

export function floorPlanItem({furnitureStyle, height, ...item}) {return item;}
// A corrected category can change rug collisions, seating fronts and desk access.
export function planningItem(item) {
  const geometry=floorPlanItem(item);
  return item.furnitureStyle && item.furnitureStyle!==appearance(geometry).style
    ? {...geometry,furnitureStyle:item.furnitureStyle} : geometry;
}
export function keepAppearance(item, from) {
  const {facing,...geometry}=floorPlanItem(item);
  return {...geometry, ...(from?.facing != null ? {facing:from.facing} : {}), ...(from?.height != null ? {height:from.height} : {}),
    ...(from?.furnitureStyle ? {furnitureStyle:from.furnitureStyle} : {})};
}
