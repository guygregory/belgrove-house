"""Exercise this release over HTTP using Playwright in a new browser context."""
import argparse
from contextlib import contextmanager
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import threading

from playwright.sync_api import sync_playwright


class Static(SimpleHTTPRequestHandler):
    def log_message(self, message, *args):
        pass


@contextmanager
def website(url):
    if url:
        yield url.rstrip('/') + '/'
        return
    docs = Path(__file__).resolve().parents[2] / 'docs'
    handler = partial(Static, directory=str(docs))
    with ThreadingHTTPServer(('127.0.0.1', 0), handler) as server:
        t = threading.Thread(target=server.serve_forever, daemon=True)
        t.start()
        try:
            yield f'http://127.0.0.1:{server.server_port}/'
        finally:
            server.shutdown()
            t.join()


def verify(page, base, loops):
    bad = []
    page.on('pageerror', lambda error: bad.append(str(error)))
    page.context.on('response', lambda response: bad.append(f'{response.status} {response.url}')
                    if response.status >= 400 else None)
    page.on('console', lambda m: bad.append(m.text) if 'GL_INVALID_' in m.text else None)
    page.emulate_media(reduced_motion='no-preference')
    page.goto(base, wait_until='domcontentloaded')
    page.wait_for_selector('#begin:visible,#fallback:visible', timeout=120000)
    if page.locator('#fallback').is_visible():
        raise RuntimeError(f'3D unavailable. Check GPU acceleration and site files. {bad}')
    page.evaluate("async () => {window.readTour = (await import('./app.js')).status}")
    assert page.evaluate("readTour().mode === 'opening' && !readTour().audioRunning")
    credit = page.locator('.attribution')
    assert credit.is_visible() and '© OpenStreetMap contributors' in credit.inner_text()
    print('Ready in', round(page.evaluate('performance.now()')/1000, 2), 'seconds')
    page.locator('#about').click()
    assert '© OpenStreetMap contributors' in page.locator('#guide small:visible').inner_text()
    page.locator('#dismiss').click()
    page.locator('#begin').click()
    page.wait_for_function('() => readTour().audioRunning && readTour().frame > 0')
    s = page.evaluate('readTour()')
    if s['samples'] is not None:
        assert abs(s['samples'] / s['rate'] - 33.92) < 1e-5
    print('Playing', s['format'], s['rate'], 'Hz')
    credit.wait_for(state='hidden', timeout=8000)
    assert not page.locator('footer').is_visible()
    for i in range(1, loops + 1):
        page.wait_for_function('end => readTour().elapsed >= end', arg=33.92*i+.12, timeout=60000)
        assert page.evaluate("readTour().audioRunning && readTour().mode === 'cinematic'")
        print('Completed loop', i)
    page.wait_for_function('() => readTour().frame >= 283 && readTour().frame < 297', timeout=50000)
    page.mouse.move(500, 350)
    page.mouse.down()
    page.mouse.move(514, 356)
    page.mouse.up()
    page.wait_for_function("() => readTour().mode === 'manual' && readTour().fading")
    page.wait_for_function("""() => {
        const [w,h] = readTour().render.resolution;
        return Math.abs(h - w * innerHeight / innerWidth) < 1;
    }""", timeout=3000)
    assert page.evaluate("['office','void'].includes(readTour().render.key)")
    assert credit.is_visible()
    page.wait_for_function('() => readTour().render.filmWeight < .95 && readTour().render.filmWeight > 0')
    page.locator('#cinematic').click()
    page.wait_for_function('() => readTour().audioRunning && !readTour().fading && readTour().frame < 28')
    page.wait_for_function('() => readTour().render.filmWeight === 1')
    page.locator('#cinematic').click()
    page.wait_for_function('() => readTour().paused')
    page.keyboard.press('ArrowRight')
    page.wait_for_function('() => readTour().render.filmWeight < .75 && readTour().render.filmWeight > .25')
    page.wait_for_function('() => readTour().render.filmWeight === 0', timeout=5000)
    assert page.evaluate("readTour().mode === 'manual' && readTour().weather === 'daylight'")
    assert page.locator('[data-light=daylight]').get_attribute('aria-pressed') == 'true'
    print('Daylight fade, replay during a fade and takeover from pause passed')
    page.locator('#cinematic').click()
    page.wait_for_function("() => readTour().audioRunning && readTour().render.filmWeight === 1")
    page.locator('#mode').click()
    page.locator('[data-light=rain]').click()
    for view in ('tube', 'office'):
        page.locator(f'[data-view={view}]').click()
        page.wait_for_function("() => readTour().render.key === 'flight' && readTour().flight > 0")
        page.wait_for_function('id => readTour().view === id && readTour().render.key === id', arg=view)
        assert page.evaluate("readTour().weather === 'rain'")
    page.wait_for_function('() => !readTour().fading && !readTour().audioRunning')
    page.locator('#overlays').click()
    credit.wait_for(state='hidden')
    page.locator('#overlays').click()
    credit.wait_for(state='visible')
    page.locator('#auto').click()
    page.wait_for_function("() => readTour().mode === 'auto'")
    credit.wait_for(state='hidden', timeout=8000)
    page.mouse.move(450, 310)
    credit.wait_for(state='visible')
    assert page.locator('footer').is_visible() and page.evaluate("readTour().mode === 'auto'")
    print('Map credit follows the scene controls and remains on the title and in the guide')
    page.keyboard.press('Home')
    page.wait_for_function("() => readTour().view === 'entrance' && readTour().render.key === 'entrance'")
    entrance = page.evaluate('readTour()')
    x, y, z = entrance['eye']
    assert x > 20 and 9 < y < 13 and z < -70 and 15 < entrance['lens'] < 16, 'Check the Euston Road camera'
    print('Home returns to the wide entrance view across Euston Road')
    names = ['Entrance', 'Tube', 'West walkway', 'South garden', 'Office', 'Rooftop']
    assert page.locator('[data-view] span').all_text_contents() == names
    page.keyboard.press('6')
    page.wait_for_function("() => readTour().flight > .3")
    page.keyboard.press('4')
    page.wait_for_function("() => readTour().render.key === 'garden' && readTour().flight === null")
    page.keyboard.press('6')
    page.wait_for_function("() => readTour().render.key === 'rooftop' && readTour().flight === null")
    roof = page.evaluate('readTour()')
    x, y, z = roof['eye']
    assert -16 < x < -14 and 68 < y < 69 and 20 < z < 21 and 20 < roof['lens'] < 21
    page.emulate_media(reduced_motion='reduce')
    for index, key in enumerate(('entrance', 'tube', 'walkway', 'garden', 'office', 'rooftop'), 1):
        page.keyboard.press(str(index))
        page.wait_for_function('key => readTour().render.key === key', arg=key)
        assert page.evaluate('key => readTour().view === key && readTour().flight === null', key)
    print('Mid-flight redirection, Rooftop and all six shortcuts with reduced motion passed')
    if bad:
        raise RuntimeError(bad)
    print('Playback, zoom takeover, restart, rain, Tube and Office checks passed')


def verify_cinematic_frames(page, base):
    """Check the zooms with skipped frames and the foreground rain on the skyline."""
    probe = base + '__cinematic_check.html'
    page.route(probe, lambda route: route.fulfill(
        content_type='text/html', body='<canvas style="width:640px;height:360px"></canvas>'))
    page.goto(probe)
    model = page.evaluate_handle("""async () => {
        const {World} = await import('./scene.js');
        const canvas = document.querySelector('canvas');
        const world = new World(canvas, () => {});
        await world.load(() => {});
        world.requestTier(0);
        world.updateTier();
        const T = await import('./vendor/three.module.min.js');
        const {Flight} = await import('./swoop.js');
        const {view} = await import('./camera.js');
        return {world, T, Flight, view};
    }""")
    results = page.evaluate("""({world}) => {
        const canvas = world.canvas;
        const draw = (frame, weather=null, time=0) => world.render({film:true, frame, weather, time});
        function capture(previous, frame) {
            draw(previous);
            draw(frame);
            return canvas.toDataURL();
        }
        const leaks = [294, 295, 296, 367].filter(f => capture(f < 300 ? 293 : 366, f) !== capture(71, f));
        function moves(weather) {
            draw(109, weather, 1.8);
            const still = canvas.toDataURL();
            draw(109, weather, 1.93);
            return still !== canvas.toDataURL();
        }
        return {leaks, rain:moves('rain'), sun:moves('daylight')};
    }""", model)
    assert not results['leaks'], f"Previous view leaked into frames {results['leaks']}"
    assert results['rain'] and not results['sun'], 'Check rain against the fixed skyline camera'
    print('Zoom frames passed with continuous and skipped playback')
    print('Foreground rain visible across the skyline')
    page.evaluate("""async ({world, T}) => {
        const {handover, Orbit} = await import('./camera.js');
        const {canvas, tour} = world;
        canvas.style.width = '392px';
        canvas.style.height = '673px';
        // Probe the visible brickwork on either side of the entrance at Low.
        // Raycasting uses the current draw range, including distance-based detail.
        const ray = new T.Raycaster(new T.Vector3(), new T.Vector3(0,0,1), 0, 3);
        function checkPiers(frame, stage) {
            const walls = world.entries.filter(e => e.group === 'ground' && !e.glass && e.mesh.visible);
            for (const x of [-8.38, 8.38]) for (const y of [3, 31, 43]) {
                ray.ray.origin.set(x,y,-41);
                const hits = ray.intersectObjects(walls.map(e => e.mesh), false);
                if (!hits.some(({object, face}) => {
                    const id = object.geometry.attributes.surface.getX(face.a) & 1023;
                    return tour.surfaces[id].texture === 'London_stock';
                })) throw Error('Missing brick pier at ' + [x,y,frame,stage]);
            }
        }
        for (const frame of [31, 70, 107]) {
            world.render({film:true, frame, time:0, paused:true});
            checkPiers(frame, 'film');
            const orbit = new Orbit(handover(tour,frame));
            orbit.rotate(.02,.19);
            for (const amount of [0, -1, -.63]) {
                const pose = orbit.zoom(amount);
                world.render({film:false, frame, pose, weather:'daylight', time:0});
                checkPiers(frame, 'zoom ' + amount);
            }
        }
    }""", model)
    print('Low quality brick piers passed in all three aerial shots and after manual zoom')
    page.evaluate("""async ({world, Flight, view}) => {
        const {handover, Orbit} = await import('./camera.js');
        const {canvas, camera, tour} = world;
        const gl = world.renderer.getContext();
        for (const [width, height, frame] of [[390,844,31], [844,390,289], [640,360,598]]) {
            canvas.style.width = width + 'px';
            canvas.style.height = height + 'px';
            world.render({film:true, frame, time:0, paused:true});
            if (camera.aspect !== 16/9) throw Error('Cinematic lost its framing');
            const pose = new Orbit(handover(tour, frame)).pose;
            world.render({film:false, frame, pose, time:0});
            const viewport = gl.getParameter(gl.VIEWPORT);
            const aspect = width/height;
            if (![0,0,canvas.width,canvas.height].every((n,i) => n === viewport[i]) ||
                camera.aspect !== aspect) throw Error('Bars or stretching on takeover at ' + frame);
            const fov = camera.fov;
            const flight = new Flight(tour, pose, view(tour, 'entrance'));
            world.render({film:false, frame, pose:flight.sample(0, aspect, .8), time:0});
            if (Math.abs(camera.fov - fov) > 1e-6) throw Error('Lens jump on departure at ' + frame);
        }
    }""", model)
    print('Full viewport and smooth departure passed in portrait, landscape and 16:9')
    page.evaluate("""async ({world}) => {
        const {handover} = await import('./camera.js');
        for (const [frame, weather] of [[30,null], [70,null], [270,null], [598,'rain'], [598,'golden']]) {
            const pose = handover(world.tour,frame);
            function draw(weight) {
                const fade = weight ? {frame, key:pose.key, weather, weight} : null;
                world.render({film:false, frame, pose, weather:'daylight', fade, time:1});
                return world.canvas.toDataURL();
            }
            const start = draw(1), middle = draw(.5), end = draw(0);
            if (start === middle || middle === end || start === end) throw Error('Missing fade at ' + frame);
            if (world.warmMap || world.rain.object.visible) throw Error('Weather was retained at ' + frame);
            // At 16:9 the same pose without film metadata is a reference Daylight view.
            pose.cinematic = false;
            if (end !== draw(0)) throw Error('Daylight mismatch at ' + frame);
        }
    }""", model)
    print('Sky, shadows, interior grading and rain resolve to Daylight')
    glass = page.evaluate("""async ({world, view}) => {
        const {PANE} = await import('./shaders.js');
        const table = world.uniforms.finishes.value;
        const data = table.image.data;
        const saved = data.slice();
        // The fourth component of the second texel holds style and flags.
        const finish = i => table.image.width*4*i + 7;
        const walkway = view(world.tour, 'walkway');
        const excluded = ['Commute glass', 'Mirror', 'Belgrove | north light box',
                          'West | patinated planters', 'Front | Window reveals'];
        function frame(k) {
            const film = k !== 'walkway';
            world.render({film, pose:walkway, frame:film ? k : 590, weather:'daylight', time:0});
            return world.canvas.toDataURL();
        }
        function bends(k, match) {
            // Toggle just one family of windows and repeat an identical view.
            const normal = frame(k);
            world.tour.surfaces.forEach(({name}, i) => {
                if (match.test(name)) data[finish(i)] &= ~PANE;
            });
            table.needsUpdate = true;
            const flat = frame(k);
            data.set(saved);
            table.needsUpdate = true;
            return normal !== flat && normal === frame(k);
        }
        return {
            exclusions: world.tour.surfaces.every(({name}, i) =>
                !excluded.includes(name) || !(saved[finish(i)] & PANE)),
            walkway: bends('walkway', /^Promenade /),
            film: bends(628, /^Promenade /),
            nearby: bends(109, /^CityPane/),
            distant: bends(109, /^Film facade /),
        };
    }""", model)
    assert all(glass.values()), f'Check window reflection coverage and repeatability {glass}'
    print('Window reflections passed for the west walkway, film, nearby buildings and skyline')
    check = Path(__file__).with_name('check_flights.js').read_text('utf-8')
    flights = page.evaluate(check, model)
    assert flights == {'pairs': 30, 'panes': 10}, flights
    print('All 30 preset flights cleared the model, including ten through office windows')
    model.dispose()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--url', help='Preview a deployed copy instead of the local docs folder')
    parser.add_argument('--channel', choices=['chrome', 'msedge'], help='Use an installed Chromium browser')
    parser.add_argument('--loops', type=int, default=1)
    args = parser.parse_args()
    with website(args.url) as base, sync_playwright() as pw:
        browser = pw.chromium.launch(channel=args.channel, headless=True,
                                     args=['--enable-webgl', '--enable-gpu', '--mute-audio'])
        try:
            page = browser.new_page(viewport={'width': 1280, 'height': 800})
            verify(page, base, args.loops)
            verify_cinematic_frames(page, base)
        finally:
            browser.close()


if __name__ == '__main__':
    main()
