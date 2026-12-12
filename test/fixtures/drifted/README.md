# acme-lib

## Install

```sh
npm install acme-lib@2.4.0
npm run build
npm run deploy
make test
make release
acme --verbose --out dist --no-color
acme --colour
acme build --watch --fast
pip install acme-py==2.0.0
```

See the [guide](docs/guide.md#getting-started), the [missing guide](docs/nope.md), and [usage](#usage).
Also [bad anchor](docs/guide.md#quickstart) and [the API](#api-reference).

## Usage

```js
import { add, subtract, Client } from 'acme-lib';
import { slug } from 'acme-lib/utils';
import { thing } from 'acme-lib/helpers';
import acme from 'acme-lib';
import type { ClientOptions } from 'acme-lib';

add(1, 2);
Client.create({});
Client.destroy();
acme.add(1, 2);
acme.multiply(2, 3);
```

```ts
import { Client, ClientOptions, Missing } from 'acme-lib';
const opts: ClientOptions = { baseUrl: 'x' };
```

```js
import { add } from 'acme-lib';
console.log(add(2, 2));
```

```output
5
```

<!-- docrot: run -->
```js
import { config } from 'acme-lib';
if (config.retries !== 3) throw new Error('bad');
console.log(config.timeout);
```

<!-- docrot: skip -->
```js
import { nothingHere } from 'acme-lib';
```

```python
from acme_py import greet, farewell
from acme_py import Greeter
Greeter.hello
Greeter.goodbye
import acme_py.missing_mod
```

## API reference

Nothing here.
