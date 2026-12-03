// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Script} from "forge-std/Script.sol";
import {CertChainRegistry} from "../src/CertChainRegistry.sol";
import {ICertChainRegistry} from "../src/ICertChainRegistry.sol";

/**
 * @title SeedAnvil
 * @notice Idempotently registers a demo issuer and authorizes its wallet on a deployed registry.
 */
contract SeedAnvil is Script {
    function run() external {
        address registryAddress = vm.envAddress("REGISTRY_ADDRESS");
        string memory issuerId = vm.envOr("DEMO_ISSUER_ID", string("org_fixture"));
        address issuerWallet = vm.envAddress("DEMO_ISSUER_WALLET");

        CertChainRegistry registry = CertChainRegistry(registryAddress);

        vm.startBroadcast();
        if (registry.getIssuer(issuerId).status == ICertChainRegistry.IssuerStatus.NONE) {
            registry.registerIssuer(issuerId);
        }
        if (registry.getAuthorizedWallet(issuerId) != issuerWallet) {
            registry.authorizeIssuerWallet(issuerId, issuerWallet);
        }
        vm.stopBroadcast();
    }
}
