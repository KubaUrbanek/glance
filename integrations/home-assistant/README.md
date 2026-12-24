# Dom

Keep the existing push endpoint, credential, entity IDs and labels. Merge the header, payload and
automation from glance.yaml. Move the private list to shared_entities. Do not replace the live list with
the empty list in this repository. Add only real scene IDs and friendly labels.
Each scene may have a targets mapping keyed by entity ID. Copy every desired
state (quoted on/off strings) and every desired attribute with its original type
from the reviewed scene definition. Omit targets if completeness is uncertain.
Only use static light-only scenes whose HA entity_id attribute lists all members.
Recheck definitions after edits and remove approval before changing a scene.
Missing members or unknown attributes yield unknown status. Comparison is exact.
The scene timestamp only indicates activation. Existing snapshots remain readable.

## Optional control

1. Verify individual lights and scene definitions in private HA, including linked
   automations. Exclude groups, indirect loads and any unknown effects.
   Set control to the YAML boolean true only on those reviewed shared_entities
   entries. All other entries, including old payloads, remain read-only.
   The sender rejects grouped lights and scenes without complete member targets.
   The receiver rechecks live member IDs, availability and group attributes before
   invoking services. These checks cannot detect indirect automation side effects.
2. Keep the existing Glance login, session secret, GLANCE_HA_PUSH_KEY and Redis.
   Use production-only Vercel secrets GLANCE_HOME_CONTROL_KEY and GLANCE_HOME_CLAIM_KEY
   with distinct random values (at least 32 characters each, independent of login
   and push). Keep preview storage and credentials separate. Redis needs GETDEL.
3. In HA secrets.yaml set glance_claim_authorization to Bearer followed by a space
   and the claim key. Merge control.yaml as a separate HA package. Populate lights
   with the approved IDs and scenes with a mapping from each approved ID to its
   complete list of approved light IDs. Validate the package before enabling it.
   Remove the previous ten-second claim automation if present. The new script
   has no timer. The existing once-per-minute push returns a boolean hint only.
   With control enabled this costs one Redis EXISTS read per push, zero extra HA
   requests while idle. Only a true hint triggers a separate authenticated claim
   and a follow-up snapshot after three seconds. No new service or inbound port.
   A command normally waits up to a minute. If the push is missed, let it expire
   and verify the latest state before trying again. No delivery guarantee.
4. Set GLANCE_HOME_ALLOWED to the comma-separated approved IDs on the production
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
