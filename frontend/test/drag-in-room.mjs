// Locate a movable mesh using the same hover and selection feedback as the editor.
export async function furniturePoint(page, wantedId) {
  const model = page.getByRole('img', {name: 'Interactive 3D room model'});
  await model.scrollIntoViewIfNeeded();
  const box = await model.boundingBox();
  const selection = page.locator('.room-preview').getByLabel('Furniture in 3D');
  for (let row = 0; row <= 12; row++) {
    for (let column = 0; column <= 18; column++) {
      const x = box.x + box.width * (.2 + column / 30);
      const y = box.y + box.height * (.25 + row / 24);
      await page.mouse.move(x, y);
      if (await model.evaluate(element => element.style.cursor) !== 'move') continue;
      await page.mouse.click(x, y);
      const id = await selection.inputValue();
      if (!wantedId || id === wantedId) return {x, y, id};
    }
  }
  throw new Error('Could not pick ' + (wantedId || 'any furniture') + ' in the 3D room.');
}
