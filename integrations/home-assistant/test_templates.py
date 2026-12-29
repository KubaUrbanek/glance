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
assert len(choices) == 2
lamp = 'light.mock'
scene = 'scene.mock'
targets = {lamp: {'state': 'on', 'brightness': 50}}
members = [lamp]
attrs = {'brightness': 50}
ctx = dict(states=lambda name: 'unknown' if name == scene else 'on',
           state_attr=lambda name, key: members if name == scene and key == 'entity_id' else attrs.get(key),
           has_value=lambda name: True)


def tile(control=False):
    rendered = push.render(entities=[dict(id=scene, label='Test', targets=targets, control=control)], **ctx)
    return json.loads(rendered)['tiles'][0]


def status():
    return tile()['match']


assert status() == 'active'
assert not tile()['eligible'] and not tile(True)['eligible']
for choice, intent in zip(choices, ['on', 'off']):
    for target in [lamp, 'light.other', scene, 'switch.mock']:
        result = env.from_string(choice['conditions']).render(
            target_id=target, approved_light=lamp, intent=intent, is_state=lambda *_: True, **ctx)
        assert result.strip() == str(target == lamp)
attrs['entity_id'] = ['light.nested']
assert status() == 'unknown' and not tile(True)['eligible']
assert env.from_string(choices[0]['conditions']).render(
    target_id=lamp, approved_light=lamp, intent='on', is_state=lambda *_: True, **ctx
).strip() == 'False'
del attrs['entity_id']
attrs['brightness'] = 51
assert status() == 'inactive'
attrs.clear()
assert status() == 'unknown'
members.append('switch.mock')
assert status() == 'unknown'

# Only explicitly selected ink sensors, never their IDs or arbitrary attributes.
devices = [
    dict(id='binary_sensor.mock', label='Contact'),
    dict(id='climate.mock', label='Test', temperatureUnit='°C'),
    dict(id='sensor.mock', label='Printer', ink=dict(black='sensor.k', cyan='sensor.c', yellow='sensor.y')),
]
values = {'sensor.k': '0', 'sensor.c': '101', 'sensor.y': 'unavailable'}
fields = {'current_temperature': 20.5, 'temperature': 22, 'device_class': 'door', 'unit_of_measurement': '%'}
payload = push.render(entities=devices + [devices[-1], dict(id="sensor.k", label="Duplicate")], states=lambda name: values.get(name, 'on'),
                      state_attr=lambda name, field: fields.get(field),
                      is_number=lambda value: isinstance(value, (int, float)))
door, climate, printer = json.loads(payload)['tiles']
assert door['door'] and not climate['door']
assert climate['current'] == 20.5 and climate['target'] == 22
assert printer['ink'] == {'black': 0} and 'sensor.k' not in payload
assert all(not item['eligible'] for item in (door, climate, printer))
