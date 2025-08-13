import fs from "fs";

import inquirer from 'inquirer';
import chalk from 'chalk';
import ora from 'ora';

import {CurveCalculator, DEV_CREATE_CPMM_POOL_PROGRAM, Percent, Sega} from '@sega-so/sega-sdk';
import {Keypair, PublicKey} from "@solana/web3.js";
import bs58 from "bs58";
import {getConnection, Network} from "@sega-so/sega-sdk";
import BN from "bn.js";


import {
    ASSOCIATED_TOKEN_PROGRAM_ID,
    TOKEN_PROGRAM_ID,
    AccountLayout,
    getAssociatedTokenAddress,
} from "@solana/spl-token";

require("dotenv").config();

const network = Network.SonicMainnet;
const connection = getConnection(network);
const wallet = Keypair.fromSecretKey(bs58.decode(process.env.WALLET));

const allPools = loadJsonFile("./pools.json");

const sonicMint = "mrujEYaN1oyQXDHeYNxBYpxWKVkQ2XsGxfznpifu4aL";

const poolIds = {
    "FOMO/SONIC": "ARhj9Tqeejw6t96MujUD5RDaL2szHPYbgaCV23TE4G4K",
    "SONIC/CHILL": "FmH2XRYcq3mL9fXNGq2ko5d4YctB3J2V6u5GYAtAsnm7",
    "SONIC-CHILLDOGE": "C7h1NQHarfvdZcwRgm2AcNHviwUba5yNdAbWZUJ4UwF1"
}

async function sega_swap(
    poolId: string,
    amount: BN
) {
    const sega = await Sega.load({
        cluster: "mainnet",
        connection,
        owner: wallet,
        apiRequestInterval: 5 * 60 * 1000,
        apiRequestTimeout: 10 * 1000,
        apiCacheTime: 5 * 60 * 1000,
        blockhashCommitment: 'confirmed',
    });
    try {
        const data = await sega.cpmm.getPoolInfoFromRpc(poolId);

        const poolInfo = data.poolInfo;
        const poolKeys = data.poolKeys;
        const rpcData = data.rpcData;


        const inputAmount = amount;

        const baseIn = sonicMint == poolInfo.mintA.address;

        const swapResult = CurveCalculator.swap(
            inputAmount,
            baseIn ? rpcData.baseReserve : rpcData.quoteReserve,
            baseIn ? rpcData.quoteReserve : rpcData.baseReserve,
            rpcData.configInfo!.tradeFeeRate
        );

        const { execute } = await sega.cpmm.swap({
            poolInfo,
            poolKeys,
            inputAmount,
            swapResult,
            slippage: 0.001,
            baseIn
        });

        const {txId } = await execute({ sendAndConfirm: true });

        console.log(chalk.green("swap success:"), `https://explorer.sonic.game/tx/${txId}`);

        return {swapResult, err: null}
    }catch (e) {
        console.log(chalk.bgRed("swap error"));
        return { swapResult: null, err: e}
    }

}


async function sega_deposit_lp(
    poolId: string,
    amount: BN
) {
    const sega = await Sega.load({
        cluster: "mainnet",
        connection,
        owner: wallet,
        apiRequestInterval: 5 * 60 * 1000,
        apiRequestTimeout: 10 * 1000,
        apiCacheTime: 5 * 60 * 1000,
        blockhashCommitment: 'confirmed',
    });
    try {
        const data = await sega.cpmm.getPoolInfoFromRpc(poolId);

        const poolInfo = data.poolInfo;
        const poolKeys = data.poolKeys;

        const inputAmount = amount;
        const p = new Percent(new BN(0.001));

        const { execute } = await sega.cpmm.addLiquidity({
            poolInfo,
            poolKeys,
            payer: wallet.publicKey,
            inputAmount: inputAmount,
            baseIn: true,
            slippage: p
        })
        const {txId } = await execute({ sendAndConfirm: true });

        console.log(chalk.green("add lp transaction:"), `https://explorer.sonic.game/tx/${txId}`);
    } catch (e) {

        console.log(chalk.bgRed("deposit lp error"));
    }

}

async function sega_swap_deposit_lp(
    amount: number,
    pool: string
) {

    let poolId = poolIds[pool];
    if (!poolId) {
        console.log(chalk.red("not supported pool"));
        return;
    }
    const sega = await Sega.load({
        cluster: "mainnet",
        connection,
        owner: wallet,
        apiRequestInterval: 5 * 60 * 1000,
        apiRequestTimeout: 10 * 1000,
        apiCacheTime: 5 * 60 * 1000,
        blockhashCommitment: 'confirmed',
    });

    let poolInfo = await sega.cpmm.getPoolInfoFromRpc(poolId);

    const baseIn = sonicMint == poolInfo.poolInfo.mintA.address;

    let mintABalance = await getTokenBalance(wallet.publicKey.toString(), poolInfo.poolInfo.mintA.address);
    let mintBBalance = await getTokenBalance(wallet.publicKey.toString(), poolInfo.poolInfo.mintB.address);

    // validate balance
    if (baseIn) {
        if (amount > mintABalance.uiAmount) {
            console.log(chalk.red("Insufficient balance"));
            return
        }
    } else {
        if(amount > mintBBalance.uiAmount) {
            console.log(chalk.red("Insufficient balance"));
            return
        }
    }

    let totalAmount = amount;
    let price = poolInfo.poolInfo.price;
    let extraAmount = 0;
    if (baseIn) {
        if (mintBBalance.uiAmount / price < totalAmount) {
            extraAmount += mintBBalance.uiAmount / price;
        }

    } else {
        if (mintABalance.uiAmount * price < totalAmount) {
            extraAmount += mintABalance.uiAmount * price;
        }
    }
    let swapAmount = totalAmount / 2;
    if (extraAmount > 0) {
        swapAmount = Math.floor((amount - (totalAmount + extraAmount) / 2) * Math.pow(10, 9)) / Math.pow(10,9);
    }

    // swap token
    let { swapResult, err} = await sega_swap(poolId, new BN(swapAmount * 10 ** 9));
    if (err != null) {
        return
    }

    let _decimal = baseIn ? poolInfo.poolInfo.mintB.decimals : poolInfo.poolInfo.mintA.decimals;
    let tAmount = swapResult.destinationAmountSwapped.toNumber() / 10 ** _decimal + (baseIn ? mintBBalance.uiAmount : mintABalance.uiAmount);

    let depositAmount = baseIn ? tAmount / poolInfo.poolInfo.price : tAmount * poolInfo.poolInfo.price;

    depositAmount = Math.floor(depositAmount * Math.pow(10, _decimal)) / Math.pow(10,_decimal);

    // deposit to pool
    depositAmount = depositAmount > (amount - swapAmount) ? (amount - swapAmount) : depositAmount;
    await sega_deposit_lp(poolId, new BN(depositAmount * 10 ** 9));
}


async function getTokenBalance(
    wallet: string,
    mint: string
) {
    try {
        let accountInfo = await connection.getAccountInfo(new PublicKey(mint));
        let account = await getAssociatedTokenAddress(
            new PublicKey(mint),
            new PublicKey(wallet),
            true,
            accountInfo.owner,
            ASSOCIATED_TOKEN_PROGRAM_ID
        );
        let balance = await connection.getTokenAccountBalance(account);

        return balance.value

    } catch (e) {
        return null
    }
}

async function sega_withdraw_lp(
    withdrawAmount: BN,
    poolId: string,

) {
    const sega = await Sega.load({
        cluster: "mainnet",
        connection,
        owner: wallet,
        apiRequestInterval: 5 * 60 * 1000,
        apiRequestTimeout: 10 * 1000,
        apiCacheTime: 5 * 60 * 1000,
        blockhashCommitment: 'confirmed',
    });

    const data = await sega.cpmm.getPoolInfoFromRpc(poolId);

    const poolInfo = data.poolInfo;
    const poolKeys = data.poolKeys;
    let {execute } = await sega.cpmm.withdrawLiquidity({
        poolInfo,
        poolKeys,
        payer: wallet.publicKey,
        lpAmount: withdrawAmount,
        slippage: new Percent(new BN(0.001)),
    });

    const {txId } = await execute({ sendAndConfirm: true });

    console.log("withdraw lp transaction:", `https://explorer.sonic.game/tx/${txId}`);

}

function loadJsonFile(file: string) {
    const data = fs.readFileSync(file, {encoding: "utf8"});
    return JSON.parse(data);
}


async function getUserPools(
    wallet: string
) {

    const tokenAccounts = await connection.getTokenAccountsByOwner(
        new PublicKey(wallet),
        {
            programId: TOKEN_PROGRAM_ID, // pool mint is normal token program
        }
    );

    let pools = [];
    for (const { pubkey, account } of tokenAccounts.value) {
        const mint = AccountLayout.decode(account.data).mint.toBase58();
        if (allPools[mint]) {
            pools.push(mint)
        }
    }
    let result = [];
    for (const poolMint of pools) {

        let poolBalance = await getTokenBalance(wallet, poolMint);
        let poolInfo = allPools[poolMint];
        console.log(chalk.yellow("pool:"), chalk.bgCyan(`${poolInfo["mintA"].symbol}/${poolInfo["mintB"].symbol}`), "balance:", chalk.green(poolBalance.uiAmount));
        result.push({
            poolId: poolInfo["pool"]["id"],
            poolMint: poolMint,
            poolName: `${poolInfo["mintA"].symbol}/${poolInfo["mintB"].symbol}`,
            poolBalance: poolBalance
        })
    }

    return result;

}

async function checkPoolSize(
    poolName: string,
    withdrawAmount: number,
    userPoolInfo: any
) {

    let poolInfo = userPoolInfo.find(item => item.poolName == poolName);
    if (!poolInfo) {
        return false;
    }

    return withdrawAmount <= poolInfo.poolBalance.uiAmount;
}

async function main() {

    console.log(chalk.green("🚀 oneClickLP tool"));
    console.log(chalk.green("current wallet:", wallet.publicKey.toString()));

    const answers = await inquirer.prompt([
        {
            type: 'list',
            name: 'action',
            message: 'select operation:',
            choices: ['deposit LP', 'withdraw LP', 'pools'],
        },
    ]);

    if (answers.action === 'deposit LP') {
        console.log(`start deposit pool`);
        // add lp

        const depositAnswer = await inquirer.prompt([
            {
                type: 'list',
                name: 'poolName',
                message: 'select one pool:',
                choices: ["FOMO/SONIC", "SONIC/CHILL", "SONIC-CHILLDOGE"],
            },
            {
                type: 'input',
                name: 'amount',
                message: 'please input amount:',
            },
        ]);

        await sega_swap_deposit_lp(Number(depositAnswer.amount), depositAnswer.poolName);

    } else if (answers.action === 'withdraw LP') {
        console.log("start withdraw pool");
        console.log("your pools info:");
        let userPoolInfo = await getUserPools(wallet.publicKey.toString());
        let poolName = userPoolInfo.map(function (value) {
            return value.poolName;
        })
        const withdrawAnswer = await inquirer.prompt([
            {
                type: 'list',
                name: 'poolName',
                message: 'select one pool:',
                choices: poolName,
            },
            {
                type: 'input',
                name: 'amount',
                message: 'please input amount:',
            },
        ]);
        console.log(withdrawAnswer.poolName, withdrawAnswer.amount);

        // validate pool
        let validate = await checkPoolSize(withdrawAnswer.poolName, Number(withdrawAnswer.amount), userPoolInfo);
        if (!validate) {
            console.log(chalk.bgRed("error: invalid withdraw amount!"));
            return
        }
        let poolInfo = userPoolInfo.find(item => item.poolName == withdrawAnswer.poolName);
        // remove lp
        await sega_withdraw_lp(new BN(withdrawAnswer.amount * 10 ** poolInfo.poolBalance.decimals), poolInfo["poolId"]);

    } else if (answers.action === 'pools') {
        console.log(`your select: ${answers.action}`);
        // show pools

        await getUserPools(wallet.publicKey.toString());
    }

}


main().catch();