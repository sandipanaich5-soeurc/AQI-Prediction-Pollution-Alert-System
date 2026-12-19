"""Refresh the deployable copy with the local dashboard and trained forest."""
import json
import shutil
import struct
from forecasting import ROOT, CITIES, TARGETS, GASES, WEATHER, CHANGE_WEIGHT, observations, load_model
from conditions import AIR, MET, LIMITS, BANDS

WEB = ROOT / 'aerosense-web'

def write(name, value):
    (WEB / name).write_text(json.dumps(value, ensure_ascii=False, allow_nan=False,
                                       separators=(',', ':'), default=str), encoding='utf8')

def export():
    WEB.mkdir(exist_ok=True)
    (WEB / 'assets').mkdir(exist_ok=True)
    for name in ('art.js','charts.js','dashboard.js','dashboard.css','wind.svg'):
        shutil.copyfile(ROOT / 'assets' / name, WEB / 'assets' / name)
    dashboard = WEB / 'assets' / 'dashboard.js'
    js = dashboard.read_text(encoding='utf8')
    if js.count('return response.json();') != 1:
        raise ValueError('Review changes to the dashboard fetch function before export')
    dashboard.write_text("import { withLiveReadings } from './feeds.js';\n" +
                         js.replace('return response.json();',
                                    'return withLiveReadings(path,await response.json());'), encoding='utf8')
    shutil.copyfile(ROOT / 'dashboard.html', WEB / 'index.html')
    archive = {}
    for city, rows in observations().items():
        keys = ('date','station', *TARGETS, *GASES, *WEATHER,'aqi_category','dominant_pollutant')
        archive[city] = [{k:r[k] for k in keys if i >= len(rows)-7 or k in ('date', *TARGETS, 'temp')}
                         for i,r in enumerate(rows)]
    write('archive.json', archive)
    model = load_model()
    imputer, output = model.steps[0][1], model.steps[1][1]
    trees = output.regressor_.estimators_
    data = bytearray()
    starts = []
    for estimator in trees:
        t = estimator.tree_
        offsets = []
        for i in range(t.node_count):
            offsets.append(len(data))
            if t.children_left[i] == -1:
                data.extend(struct.pack('<Bddd',255,*t.value[i,:,0]))
            else:
                assert t.children_left[i] == i+1
                data.extend(struct.pack('<BId',t.feature[i],0,t.threshold[i]))
        for i,right in enumerate(t.children_right):
            if right >= 0:
                struct.pack_into('<I',data,offsets[i]+1,offsets[right])
        starts.append(offsets[0])
    (WEB / 'forest.bin').write_bytes(data)
    write('model.json',dict(starts=starts, features=model.feature_names_in_.tolist(),
        missing=imputer.indicator_.features_.tolist(), medians=imputer.statistics_.tolist(),
        scale=output.transformer_.scale_.tolist(), center=output.transformer_.mean_.tolist(),
        cities=CITIES,air=AIR,met=MET,limits=LIMITS,bands=BANDS,targets=TARGETS,
        gases=GASES,weather=WEATHER,weight=CHANGE_WEIGHT))
    print('Exported',len(trees),'trees and',len(data),'bytes')

if __name__=='__main__':
    export()
