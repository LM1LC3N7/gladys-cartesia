# Third-party notices

## Gladys integration SDK

`@gladysassistant/integration-sdk` (Apache-2.0) is installed from npm and
shipped in the Docker image under `node_modules/` with its own license file.

## Cartesia

"Cartesia" and "Sonic" are the names of the service and models this
integration talks to, used only to name them. No Cartesia code is used
(neither its Python nor its JavaScript SDK): the integration calls the public
Cartesia REST API (`docs.cartesia.ai/api-reference/tts/bytes`) with Node's
built-in `fetch`. The models, limits and error codes of `src/constants.js`
and `src/cartesia.js` follow the public Cartesia documentation.

Cartesia and its logo are trademarks of Cartesia. This integration is unofficial and is not affiliated with, endorsed or sponsored by Cartesia.
