"""Offline template checks with PyYAML and Jinja2, no HA network access."""
import json
import re
from pathlib import Path

import jinja2
import yaml


def package(name):
    return yaml.safe_load(Path(__file__).with_name(name).read_text().replace('!secret ', ''))


env = jinja2.Environment(undefined=jinja2.StrictUndefined)
env.filters['to_json'] = json.dumps
env.tests['match'] = lambda value, pattern: re.match(pattern, value)
push = env.from_string(package('glance.yaml')['rest_command']['glance_push']['payload'])
control = package('control.yaml')
assert 'automation' not in control
choices = control['script']['glance_claim_light_command']['sequence'][-1]['choose']
gate = env.from_string(package('glance.yaml')['automation'][0]['actions'][1]['if'][0]['value_template'])
for status_code, content, ready, expected in [
    (204, '', True, False), (200, {}, True, False),
    (200, {'pending': False}, True, False), (200, {'pending': 'true'}, True, False),
    (200, {'pending': True}, False, False), (200, {'pending': True}, True, True),
]:
    result = gate.render(receipt=dict(status=status_code, content=content),
                         is_state=lambda *_: ready).strip()
    assert result == str(expected)
run = env.from_string(choices[-1]['conditions'])
lamp = 'light.mock'
scene = 'scene.mock'
targets = {lamp: {'state': 'on', 'brightness': 50}}
members = [lamp]
attrs = {'brightness': 50}
ctx = dict(states=lambda name: 'unknown' if name == scene else 'on',
           state_attr=lambda name, key: members if key == 'entity_id' else attrs.get(key),
           has_value=lambda name: True)


def status():
    rendered = push.render(entities=[dict(id=scene, label='Test', targets=targets)], **ctx)
    return json.loads(rendered)['tiles'][0]['match']


def permitted():
    return run.render(target_id=scene, intent='run', lights=[lamp],
                      scenes={scene: [lamp]}, **ctx).strip() == 'True'


assert status() == 'active' and permitted()
attrs['brightness'] = 51
assert status() == 'inactive'
attrs.clear()
assert status() == 'unknown'
members.append('switch.mock')
assert status() == 'unknown' and not permitted()
