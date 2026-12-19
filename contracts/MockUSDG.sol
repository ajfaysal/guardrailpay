// SPDX-License-Identifier: MIT
pragma solidity 0.8.33;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @title MockUSDG
/// @notice Testnet-only stand-in for USDG, used to demo GuardRailPay without real funds.
/// @dev Mirrors USDG's 6-decimal denomination. Anyone can mint from the public faucet;
///      this token has no value and must never be deployed as a production asset.
///      The vault takes the token address at construction, so a production deployment
///      points at the real USDG contract instead of this mock.
contract MockUSDG is ERC20 {
    /// @notice Amount minted per faucet call: 10,000 mUSDG (6 decimals).
    uint256 public constant FAUCET_AMOUNT = 10_000 * 1e6;

    event FaucetMint(address indexed to, uint256 amount);

    constructor() ERC20("Mock USDG", "mUSDG") {}

    /// @notice USDG uses 6 decimals; mirror that so demo amounts read naturally.
    function decimals() public pure override returns (uint8) {
        return 6;
    }

    /// @notice Mint demo funds to the caller. Testnet only; unlimited calls by design.
    function faucet() external {
        _mint(msg.sender, FAUCET_AMOUNT);
        emit FaucetMint(msg.sender, FAUCET_AMOUNT);
    }
}
