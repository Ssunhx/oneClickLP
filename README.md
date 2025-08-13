
### oneClickLP

    oneClickLP is a comprehensive toolkit for interacting with the Sega DEX. Manage your liquidity easily.

#### installation

    npm install

#### prepare

    config your wallet private key on env.
    WALLET=your_private_key

#### run script

    npx ts-node --transpile-only src/sega.ts

#### features

<li> deposit lp, support auto swap
<li> withdraw lp

#### todo

- [ ] Support more DEX
- [ ] Optimize the algorithm, compare the rewards of multiple pairs, choose better pairs
- [ ] Split the amount and add it to multiple pairs to avoid impermanent loss
- [ ] Use contracts to collect funds and interact directly with the Sega contracts via CPI

