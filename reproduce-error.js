#!/usr/bin/env node

/**
 * Script to reproduce the Ponder RPC inconsistency error
 * This demonstrates the exact issue happening at HyperEVM block 12326822
 */

const https = require("https");

const RPC_URL = "https://hyperliquid-mainnet.g.alchemy.com/v2/API_KEY";
const BLOCK_HASH =
  "0x8c83fccc64b8fd7ff9c71f0b704feed225670e70522d5327af5a507445e64428"; // Fresh live error block 12326822

async function makeRpcCall(method, params) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify({
      jsonrpc: "2.0",
      method,
      params,
      id: 1,
    });

    const url = new URL(RPC_URL);
    const options = {
      hostname: url.hostname,
      port: url.port || 443,
      path: url.pathname + url.search,
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Content-Length": data.length,
      },
    };

    const req = https.request(options, (res) => {
      let body = "";
      res.on("data", (chunk) => (body += chunk));
      res.on("end", () => {
        try {
          const response = JSON.parse(body);
          resolve(response.result);
        } catch (err) {
          reject(err);
        }
      });
    });

    req.on("error", reject);
    req.write(data);
    req.end();
  });
}

async function reproduceError() {
  console.log("🔍 Reproducing Ponder RPC Inconsistency Error...\n");

  try {
    // Get block data
    console.log("📦 Fetching block data...");
    const block = await makeRpcCall("eth_getBlockByHash", [BLOCK_HASH, true]);

    if (!block) {
      console.log("❌ Block not found");
      return;
    }

    console.log(`Block Number: ${parseInt(block.number, 16)}`);
    console.log(`Block Hash: ${block.hash}`);
    console.log(`Transactions: ${block.transactions.length}\n`);

    // Get logs for the same block
    console.log("📋 Fetching logs...");
    const logs = await makeRpcCall("eth_getLogs", [{ blockHash: BLOCK_HASH }]);

    console.log(`Total Logs: ${logs.length}\n`);

    // Validate logs against block transactions (mimic Ponder's validation)
    console.log("🔍 Validating logs against transactions...\n");

    const transactionHashes = block.transactions.map((tx) => tx.hash);
    const logTransactionHashes = [
      ...new Set(logs.map((log) => log.transactionHash)),
    ];

    console.log("Transaction hashes in block:");
    transactionHashes.forEach((hash, index) => {
      console.log(`  [${index}] ${hash}`);
    });

    console.log("\nTransaction hashes referenced in logs:");
    logTransactionHashes.forEach((hash, index) => {
      console.log(`  [${index}] ${hash}`);
    });

    // Find the problematic transaction hashes
    const problemHashes = logTransactionHashes.filter(
      (logHash) => !transactionHashes.includes(logHash)
    );

    if (problemHashes.length > 0) {
      console.log("\n❌ INCONSISTENCY DETECTED!");
      console.log(
        "The following transaction hashes appear in logs but not in block transactions:"
      );
      problemHashes.forEach((hash) => console.log(`  - ${hash}`));
    }

    // Show the specific error from Ponder (fresh live error from block 12326822)
    const errorLogHash =
      "0x06c4e79979d4f1e91e9682fce97e0be5725f1e08d71b36d459915c0a65baf6b5";
    const errorBlockHash =
      "0x0e2d2639a1984396f7746dd4548bf944beeb9e08890821d5e2434b6d120f97a8";

    console.log("\n🚨 Specific Ponder Error Case:");
    console.log(`Log transaction hash:   ${errorLogHash}`);
    console.log(`Block transaction hash: ${errorBlockHash}`);

    const logHashInBlock = transactionHashes.includes(errorLogHash);
    const blockHashInBlock = transactionHashes.includes(errorBlockHash);

    console.log(`\nLog hash in block:     ${logHashInBlock ? "✅" : "❌"}`);
    console.log(`Block hash in block:   ${blockHashInBlock ? "✅" : "❌"}`);

    if (logHashInBlock && blockHashInBlock) {
      // Find indices
      const logHashIndex = transactionHashes.indexOf(errorLogHash);
      const blockHashIndex = transactionHashes.indexOf(errorBlockHash);

      console.log(`\nLog hash is at index:   ${logHashIndex}`);
      console.log(`Block hash is at index: ${blockHashIndex}`);

      console.log("\n📋 Logs referencing the problem transaction hash:");
      const problemLogs = logs.filter(
        (log) => log.transactionHash === errorLogHash
      );
      console.log(
        `Found ${problemLogs.length} logs with transaction hash ${errorLogHash}`
      );

      if (problemLogs.length > 0) {
        console.log(
          `First problematic log transaction index: ${problemLogs[0].transactionIndex}`
        );
        const expectedTxAtIndex =
          block.transactions[parseInt(problemLogs[0].transactionIndex, 16)];
        console.log(
          `Expected transaction hash at that index: ${
            expectedTxAtIndex?.hash || "NOT FOUND"
          }`
        );

        if (expectedTxAtIndex?.hash !== problemLogs[0].transactionHash) {
          console.log("\n🎯 THIS IS THE EXACT ERROR PONDER DETECTS!");
          console.log(
            `Log claims transaction hash: ${problemLogs[0].transactionHash}`
          );
          console.log(
            `But block transaction at index ${problemLogs[0].transactionIndex} has hash: ${expectedTxAtIndex?.hash}`
          );
        }
      }
    }
  } catch (error) {
    console.error("❌ Error:", error.message);
  }
}

if (require.main === module) {
  reproduceError();
}

module.exports = { reproduceError };
