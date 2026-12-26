import { edgeScrollSpeed } from './dragScroll';

describe('scrolling the list while a step is carried', () => {
  it('stays still in the middle', () => {
    expect(edgeScrollSpeed(400, 200, 800)).toBe(0);
  });

  it('goes up near the top and down near the bottom, faster at the very edge', () => {
    expect(edgeScrollSpeed(270, 200, 800)).toBeLessThan(0);
    expect(edgeScrollSpeed(205, 200, 800)).toBeLessThan(edgeScrollSpeed(270, 200, 800));
    expect(edgeScrollSpeed(730, 200, 800)).toBeGreaterThan(0);
    expect(edgeScrollSpeed(795, 200, 800)).toBeGreaterThan(edgeScrollSpeed(730, 200, 800));
  });

  it('is capped however far outside the finger is', () => {
    expect(edgeScrollSpeed(-500, 200, 800)).toBe(-14);
    expect(edgeScrollSpeed(5000, 200, 800)).toBe(14);
  });

  it('does nothing when there is no room to scroll in', () => {
    expect(edgeScrollSpeed(10, 100, 100)).toBe(0);
  });
});
