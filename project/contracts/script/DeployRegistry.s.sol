// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Script} from "forge-std/Script.sol";
import {CertChainRegistry} from "../src/CertChainRegistry.sol";

/**
 * @title DeployRegistry
 * @notice Deploys CertChainRegistry using the broadcaster passed via Forge CLI flags or env.
 */
contract DeployRegistry is Script {
    function run() external returns (CertChainRegistry registry) {
        address initialOwner = vm.envOr("INITIAL_OWNER", msg.sender);

        vm.startBroadcast();
        registry = new CertChainRegistry(initialOwner);
        vm.stopBroadcast();
    }
}
