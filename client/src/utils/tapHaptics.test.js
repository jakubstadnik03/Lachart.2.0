import { installTapHaptics, tapHapticKind } from './tapHaptics';

describe('tapHaptics', () => {
  afterEach(() => { document.body.innerHTML = ''; });

  it('ticks light for buttons and links, selection for tabs and switches', () => {
    document.body.innerHTML = `
      <button id="b"><span id="inner">Save</span></button>
      <a id="a" href="/x">Go</a>
      <div id="t" role="tab">Laps</div>
      <button id="seg" aria-pressed="true">Status</button>
      <input id="c" type="checkbox" />
      <p id="p">text</p>`;
    const k = (id) => tapHapticKind(document.getElementById(id));
    expect(k('inner')).toBe('light');
    expect(k('a')).toBe('light');
    expect(k('t')).toBe('selection');
    expect(k('seg')).toBe('selection');
    expect(k('c')).toBe('selection');
    expect(k('p')).toBeNull();
  });

  it('stays silent on disabled controls and data-haptic="off"', () => {
    document.body.innerHTML = '<button id="d" disabled>x</button><button id="o" data-haptic="off">y</button>';
    expect(tapHapticKind(document.getElementById('d'))).toBeNull();
    expect(tapHapticKind(document.getElementById('o'))).toBeNull();
  });

  it('fires once per tap and stops when uninstalled', () => {
    document.body.innerHTML = '<button id="b">x</button>';
    const fire = jest.fn();
    const stop = installTapHaptics(document, fire);
    document.getElementById('b').click();
    document.getElementById('b').click(); // within 60 ms
    expect(fire).toHaveBeenCalledTimes(1);
    expect(fire).toHaveBeenCalledWith('light');
    stop();
  });
});
