# Dom

Keep the existing push endpoint, credential, entity IDs and labels. Merge the header, payload and
automation from glance.yaml. Move the private list to shared_entities. Do not replace the live list with
the empty list in this repository. Scenes are display-only. Leave them absent if HA has none.
Each scene may have a targets mapping keyed by entity ID. Copy every desired
state (quoted on/off strings) and every desired attribute with its original type
from the reviewed scene definition. Omit targets if completeness is uncertain.
Only use static light-only scenes whose HA entity_id attribute lists all members.
Recheck definitions after edits and remove approval before changing a scene.
Missing members or unknown attributes yield unknown status. Comparison is exact.
The scene timestamp only indicates activation. Existing snapshots remain readable.

## Optional control

1. Verify the one direct lamp and its linked automations in private HA.
   Exclude groups and indirect effects. Use the exact same light ID on both
   sides, never a list. Set control: true only for this shared_entities entry.
   All other entries and older snapshots remain read-only. The receiver
   checks current availability, group attributes and the requested transition.
2. Keep the existing Glance login, session secret, GLANCE_HA_PUSH_KEY and Redis.
   Use production-only Vercel secrets GLANCE_HOME_CONTROL_KEY and GLANCE_HOME_CLAIM_KEY
   with distinct random values (at least 32 characters each, independent of login
   and push). Keep preview storage and credentials separate. Redis needs GETDEL.
3. In HA secrets.yaml set glance_claim_authorization to Bearer followed by a space
   and the claim key. Set glance_control_light to the reviewed entity ID in
   the same private file. Merge control.yaml as a separate HA package.
   Validate the configuration and load the packages before enabling control.
   Remove the previous ten-second claim automation if present. The new script
   has no timer. The existing once-per-minute push returns a boolean hint only.
   With control enabled this costs one Redis EXISTS read per push, zero extra HA
   requests while idle. Only a true hint triggers a separate authenticated claim
   and a follow-up snapshot after three seconds. No new service or inbound port.
   A command normally waits up to a minute. If the push is missed, let it expire
   and verify the latest state before trying again. No delivery guarantee.
4. Set GLANCE_HOME_ALLOWED to the single approved light ID on the production
   server only. Remove it to disable control. Keep both allowlists aligned.
   Test on an isolated instance with synthetic lights before activation.
5. The operator enters the control key in Dom over HTTPS. It is cleared on leaving
   the tab. Never use a Home Assistant token here. The browser has no HA endpoint
   for commands. A single pending command expires after 70 seconds. Each entity
   accepts one request per snapshot, with no automatic retries. A 202 response
   only acknowledges queueing. Confirmation depends on a subsequent fresh snapshot.

## Offline verification

Run `python check_idle.py` in a Home Assistant Core 2026.12.3 environment.
It executes 1440 idle cycles and a single queued action in the HA script engine
with in-memory services only. No HTTP endpoints or physical devices are called.

## Read-only device details

Keep the existing authenticated push and automation interval. To use these
fields, merge just the payload template into the private glance_push command.
Keep the existing entity list, with no control flag. No claim package or
additional credentials are needed. In HA Developer Tools → States verify:

- For a binary_sensor with device_class door, on means open. Set door: true
  only for a verified door contact if the class is absent.
- For each climate entry set temperatureUnit to the actual HA display unit
  (°C or °F). current_temperature and temperature are read independently.
- Choose one printer status sensor from one integration. Add an ink mapping
  on this entry with black, cyan, magenta and yellow keys, each pointing to
  the corresponding verified percentage sensor ID. Omit missing channels.
  Leave out alternate printer status entities from other integrations.
  The sender suppresses separate tiles for the selected ink sensor IDs.
- Other approved sensors, switches and lights use their existing id, label
  and optional room. Keep the list within 24 tiles and check the rendered
  payload locally before reloading. Do not commit private IDs or state data.
