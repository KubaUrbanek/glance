"""Run with Home Assistant Core 2026.12.3. In-memory service registry only."""

import asyncio
from pathlib import Path
import yaml
from homeassistant.core import HomeAssistant, Context, SupportsResponse
from homeassistant.helpers.script import Script
from homeassistant.helpers import config_validation as cv

packages = {
    name: yaml.safe_load(
        Path(__file__).with_name(name + ".yaml").read_text().replace("!secret ", "")
    )
    for name in ("control", "glance")
}


async def main():
    hass = HomeAssistant(str(Path.cwd()))
    calls = []

    async def push(call):
        calls.append("push")
        return {"status": 200, "content": {"pending": pending}}

    async def claim(call):
        calls.append("claim")
        return {"status": 200, "content": {"entity": "light.mock", "action": "on"}}

    async def light(call):
        calls.append("light")

    control = packages["control"]["script"]["glance_claim_light_command"]
    control["sequence"][0]["variables"]["approved_light"] = "light.mock"
    receiver = Script(hass, cv.SCRIPT_SCHEMA(control["sequence"]), "receiver", "script")

    async def run(call):
        await receiver.async_run(
            {}, context=Context()
        )

    hass.services.async_register(
        "rest_command", "glance_push", push, supports_response=SupportsResponse.OPTIONAL
    )
    hass.services.async_register(
        "rest_command",
        "glance_claim",
        claim,
        supports_response=SupportsResponse.OPTIONAL,
    )
    hass.services.async_register("script", "glance_claim_light_command", run)
    hass.services.async_register("light", "turn_on", light)
    hass.states.async_set("script.glance_claim_light_command", "off")
    hass.states.async_set("light.mock", "off")
    auto = packages["glance"]["automation"][0]
    sender = Script(hass, cv.SCRIPT_SCHEMA(auto["actions"]), "sender", "automation")
    for pending in [False, True]:
        calls.clear()
        for i in range(1 if pending else 1440):
            await sender.async_run(
                {"shared_entities": [{"id": "light.mock", "label": "test"}]},
                context=Context(),
            )
        print(pending, len(calls), calls[:4])
        assert calls == (
            ["push", "claim", "light", "push"] if pending else ["push"] * 1440
        )


asyncio.run(main())
