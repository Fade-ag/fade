/**
 * Program IDL in camelCase format in order to be used in JS/TS.
 *
 * Note that this is only a type helper and is not the actual IDL. The original
 * IDL can be found at `target/idl/fade.json`.
 */
export type Fade = {
  "address": "5t74xafsmNBxRch5pczSey9HvBfD3Qu9qsV3c2e9fbQo",
  "metadata": {
    "name": "fade",
    "version": "0.1.0",
    "spec": "0.1.0",
    "description": "FADE: parimutuel RIDE/FADE pools on KOL price calls, settled by Pyth"
  },
  "instructions": [
    {
      "name": "claimKolFees",
      "discriminator": [
        13,
        69,
        233,
        124,
        46,
        99,
        235,
        176
      ],
      "accounts": [
        {
          "name": "kol",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "battle",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  97,
                  116,
                  116,
                  108,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "battle.slug",
                "account": "battle"
              }
            ]
          }
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "battle"
              }
            ]
          }
        },
        {
          "name": "usdcMint",
          "relations": [
            "config"
          ]
        },
        {
          "name": "kolToken",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "account",
                "path": "kol"
              },
              {
                "kind": "account",
                "path": "tokenProgram"
              },
              {
                "kind": "account",
                "path": "usdcMint"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                140,
                151,
                37,
                143,
                78,
                36,
                137,
                241,
                187,
                61,
                16,
                41,
                20,
                142,
                13,
                131,
                11,
                90,
                19,
                153,
                218,
                255,
                16,
                132,
                4,
                142,
                123,
                216,
                219,
                233,
                248,
                89
              ]
            }
          }
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "associatedTokenProgram",
          "address": "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "claimPayout",
      "discriminator": [
        127,
        240,
        132,
        62,
        227,
        198,
        146,
        133
      ],
      "accounts": [
        {
          "name": "user",
          "writable": true,
          "signer": true,
          "relations": [
            "position"
          ]
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "battle",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  97,
                  116,
                  116,
                  108,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "battle.slug",
                "account": "battle"
              }
            ]
          },
          "relations": [
            "position"
          ]
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "battle"
              }
            ]
          }
        },
        {
          "name": "usdcMint",
          "relations": [
            "config"
          ]
        },
        {
          "name": "userToken",
          "writable": true
        },
        {
          "name": "position",
          "docs": [
            "Closed to the user after a successful claim (rent refund)."
          ],
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  111,
                  115,
                  105,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "battle"
              },
              {
                "kind": "account",
                "path": "user"
              }
            ]
          }
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        }
      ],
      "args": []
    },
    {
      "name": "createBattle",
      "docs": [
        "The battle starts with no KOL wallet; only the admin sets it (`set_kol_wallet`)."
      ],
      "discriminator": [
        2,
        249,
        54,
        216,
        42,
        99,
        187,
        102
      ],
      "accounts": [
        {
          "name": "creator",
          "docs": [
            "Pays rent for the battle and its vault."
          ],
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "battle",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  97,
                  116,
                  116,
                  108,
                  101
                ]
              },
              {
                "kind": "arg",
                "path": "slug"
              }
            ]
          }
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "battle"
              }
            ]
          }
        },
        {
          "name": "usdcMint",
          "relations": [
            "config"
          ]
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "slug",
          "type": "string"
        },
        {
          "name": "feedId",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        },
        {
          "name": "targetPrice",
          "type": "i64"
        },
        {
          "name": "targetExpo",
          "type": "i32"
        },
        {
          "name": "direction",
          "type": "u8"
        },
        {
          "name": "closeTs",
          "type": "i64"
        },
        {
          "name": "expiryTs",
          "type": "i64"
        }
      ]
    },
    {
      "name": "initializeConfig",
      "docs": [
        "One-time setup. The signer (the program upgrade authority) becomes admin."
      ],
      "discriminator": [
        208,
        127,
        21,
        1,
        194,
        190,
        196,
        70
      ],
      "accounts": [
        {
          "name": "admin",
          "docs": [
            "Becomes the config admin. Must be the program's upgrade authority so a",
            "third party cannot front-run initialization after deploy."
          ],
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "treasury"
        },
        {
          "name": "usdcMint"
        },
        {
          "name": "program",
          "address": "5t74xafsmNBxRch5pczSey9HvBfD3Qu9qsV3c2e9fbQo"
        },
        {
          "name": "programData"
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "protocolFeeBps",
          "type": "u16"
        },
        {
          "name": "kolFeeBps",
          "type": "u16"
        },
        {
          "name": "settleWindowSecs",
          "type": "u32"
        },
        {
          "name": "voidGraceSecs",
          "type": "u32"
        },
        {
          "name": "minBet",
          "type": "u64"
        },
        {
          "name": "uniquePrice",
          "type": "bool"
        }
      ]
    },
    {
      "name": "placeBet",
      "docs": [
        "side: 1 = Ride, 2 = Fade. Amount in USDC base units."
      ],
      "discriminator": [
        222,
        62,
        67,
        220,
        63,
        166,
        126,
        33
      ],
      "accounts": [
        {
          "name": "user",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "battle",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  97,
                  116,
                  116,
                  108,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "battle.slug",
                "account": "battle"
              }
            ]
          }
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "battle"
              }
            ]
          }
        },
        {
          "name": "usdcMint",
          "relations": [
            "config"
          ]
        },
        {
          "name": "userToken",
          "writable": true
        },
        {
          "name": "position",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  111,
                  115,
                  105,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "battle"
              },
              {
                "kind": "account",
                "path": "user"
              }
            ]
          }
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "side",
          "type": "u8"
        },
        {
          "name": "amount",
          "type": "u64"
        }
      ]
    },
    {
      "name": "setKolWallet",
      "discriminator": [
        187,
        20,
        49,
        40,
        226,
        234,
        75,
        129
      ],
      "accounts": [
        {
          "name": "admin",
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "battle",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  97,
                  116,
                  116,
                  108,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "battle.slug",
                "account": "battle"
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "kolWallet",
          "type": "pubkey"
        }
      ]
    },
    {
      "name": "settleBattle",
      "discriminator": [
        4,
        146,
        32,
        157,
        82,
        216,
        214,
        28
      ],
      "accounts": [
        {
          "name": "battle",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  97,
                  116,
                  116,
                  108,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "battle.slug",
                "account": "battle"
              }
            ]
          }
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "battle"
              }
            ]
          }
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "priceUpdate",
          "docs": [
            "Pyth receiver `PriceUpdateV2`. `Account` enforces owner == the Pyth",
            "receiver program (rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ) and the",
            "Anchor discriminator. Works with both sponsored price feed accounts and",
            "ephemeral accounts posted from a Hermes update."
          ]
        },
        {
          "name": "usdcMint",
          "relations": [
            "config"
          ]
        },
        {
          "name": "treasuryToken",
          "writable": true
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        }
      ],
      "args": []
    },
    {
      "name": "updateConfig",
      "docs": [
        "Admin only. `None` fields are left unchanged. Existing battles keep the",
        "fees, window, grace and price rule they copied at create."
      ],
      "discriminator": [
        29,
        158,
        252,
        191,
        10,
        83,
        219,
        99
      ],
      "accounts": [
        {
          "name": "admin",
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "args",
          "type": {
            "defined": {
              "name": "updateConfigArgs"
            }
          }
        }
      ]
    },
    {
      "name": "voidBattle",
      "discriminator": [
        237,
        13,
        193,
        4,
        171,
        131,
        161,
        30
      ],
      "accounts": [
        {
          "name": "battle",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  97,
                  116,
                  116,
                  108,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "battle.slug",
                "account": "battle"
              }
            ]
          }
        }
      ],
      "args": []
    }
  ],
  "accounts": [
    {
      "name": "battle",
      "discriminator": [
        81,
        148,
        121,
        71,
        63,
        166,
        116,
        24
      ]
    },
    {
      "name": "config",
      "discriminator": [
        155,
        12,
        170,
        224,
        30,
        250,
        204,
        130
      ]
    },
    {
      "name": "position",
      "discriminator": [
        170,
        188,
        143,
        228,
        122,
        64,
        247,
        208
      ]
    }
  ],
  "events": [
    {
      "name": "battleCreated",
      "discriminator": [
        33,
        66,
        118,
        96,
        130,
        0,
        113,
        218
      ]
    },
    {
      "name": "battleSettled",
      "discriminator": [
        227,
        254,
        73,
        116,
        30,
        106,
        42,
        155
      ]
    },
    {
      "name": "battleVoided",
      "discriminator": [
        81,
        145,
        124,
        76,
        120,
        27,
        178,
        211
      ]
    },
    {
      "name": "betPlaced",
      "discriminator": [
        88,
        88,
        145,
        226,
        126,
        206,
        32,
        0
      ]
    },
    {
      "name": "configUpdated",
      "discriminator": [
        40,
        241,
        230,
        122,
        11,
        19,
        198,
        194
      ]
    },
    {
      "name": "kolFeesClaimed",
      "discriminator": [
        45,
        4,
        15,
        24,
        70,
        216,
        174,
        237
      ]
    },
    {
      "name": "kolWalletSet",
      "discriminator": [
        234,
        124,
        26,
        65,
        187,
        195,
        20,
        216
      ]
    },
    {
      "name": "payoutClaimed",
      "discriminator": [
        200,
        39,
        105,
        112,
        116,
        63,
        58,
        149
      ]
    }
  ],
  "errors": [
    {
      "code": 6000,
      "name": "unauthorized",
      "msg": "Signer is not the config admin"
    },
    {
      "code": 6001,
      "name": "notUpgradeAuthority",
      "msg": "Signer is not the program upgrade authority"
    },
    {
      "code": 6002,
      "name": "feeTooHigh",
      "msg": "Protocol fee + KOL fee exceeds 1000 bps"
    },
    {
      "code": 6003,
      "name": "invalidConfig",
      "msg": "Invalid config value (window/grace/min bet)"
    },
    {
      "code": 6004,
      "name": "paused",
      "msg": "Protocol is paused"
    },
    {
      "code": 6005,
      "name": "invalidSlug",
      "msg": "Slug must be 4-16 characters of [A-Za-z0-9]"
    },
    {
      "code": 6006,
      "name": "invalidTargetPrice",
      "msg": "Target price must be greater than zero"
    },
    {
      "code": 6007,
      "name": "invalidTargetExpo",
      "msg": "Target exponent must be between -12 and 0"
    },
    {
      "code": 6008,
      "name": "invalidDirection",
      "msg": "Direction must be 0 (Above) or 1 (Below)"
    },
    {
      "code": 6009,
      "name": "invalidCloseTime",
      "msg": "Close time must be in the future and no later than expiry"
    },
    {
      "code": 6010,
      "name": "invalidDuration",
      "msg": "Expiry must be between 60 seconds and 7 days from now"
    },
    {
      "code": 6011,
      "name": "invalidSide",
      "msg": "Side must be 1 (Ride) or 2 (Fade)"
    },
    {
      "code": 6012,
      "name": "battleNotOpen",
      "msg": "Battle is not open"
    },
    {
      "code": 6013,
      "name": "bettingClosed",
      "msg": "Betting has closed for this battle"
    },
    {
      "code": 6014,
      "name": "betTooSmall",
      "msg": "Bet is below the minimum bet"
    },
    {
      "code": 6015,
      "name": "invalidMint",
      "msg": "Mint is not the configured USDC mint"
    },
    {
      "code": 6016,
      "name": "invalidTokenOwner",
      "msg": "Token account is not owned by the signer"
    },
    {
      "code": 6017,
      "name": "invalidTreasuryAccount",
      "msg": "Treasury token account is not the treasury's USDC ATA"
    },
    {
      "code": 6018,
      "name": "battleNotExpired",
      "msg": "Battle has not reached its expiry time"
    },
    {
      "code": 6019,
      "name": "oneSidedPool",
      "msg": "One side of the pool is empty; use void_battle"
    },
    {
      "code": 6020,
      "name": "wrongPriceFeed",
      "msg": "Price update is for a different feed"
    },
    {
      "code": 6021,
      "name": "priceNotFullyVerified",
      "msg": "Price update is not fully verified"
    },
    {
      "code": 6022,
      "name": "priceBeforeExpiry",
      "msg": "Price was published before the battle expiry"
    },
    {
      "code": 6023,
      "name": "priceAfterWindow",
      "msg": "Price was published after the settlement window"
    },
    {
      "code": 6024,
      "name": "voidNotAllowed",
      "msg": "Battle cannot be voided yet"
    },
    {
      "code": 6025,
      "name": "battleNotFinal",
      "msg": "Battle is not settled or void"
    },
    {
      "code": 6026,
      "name": "alreadyClaimed",
      "msg": "Position already claimed"
    },
    {
      "code": 6027,
      "name": "nothingToClaim",
      "msg": "Nothing to claim"
    },
    {
      "code": 6028,
      "name": "kolWalletAlreadySet",
      "msg": "KOL wallet is already set for this battle"
    },
    {
      "code": 6029,
      "name": "invalidKolWallet",
      "msg": "KOL wallet cannot be the default pubkey"
    },
    {
      "code": 6030,
      "name": "notKolWallet",
      "msg": "Signer is not this battle's KOL wallet"
    },
    {
      "code": 6031,
      "name": "battleNotSettled",
      "msg": "Battle is not settled"
    },
    {
      "code": 6032,
      "name": "kolFeesAlreadyClaimed",
      "msg": "KOL fees already claimed"
    },
    {
      "code": 6033,
      "name": "noKolFees",
      "msg": "No KOL fees to claim"
    },
    {
      "code": 6034,
      "name": "mathOverflow",
      "msg": "Arithmetic overflow"
    },
    {
      "code": 6035,
      "name": "priceNotFirstAfterExpiry",
      "msg": "Price update is not the first one published at or after expiry"
    }
  ],
  "types": [
    {
      "name": "battle",
      "docs": [
        "One KOL price call. PDA `[\"battle\", slug]`.",
        "",
        "Fixed-size fields come first so clients can memcmp-filter on them; the",
        "variable-length slug is last."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "creator",
            "type": "pubkey"
          },
          {
            "name": "kolWallet",
            "docs": [
              "`Pubkey::default()` until the admin assigns a verified KOL wallet",
              "(`set_kol_wallet`). Creators cannot set it."
            ],
            "type": "pubkey"
          },
          {
            "name": "feedId",
            "docs": [
              "Pyth price feed id."
            ],
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "targetPrice",
            "type": "i64"
          },
          {
            "name": "targetExpo",
            "type": "i32"
          },
          {
            "name": "direction",
            "docs": [
              "0 = Above (RIDE wins if price > target), 1 = Below (RIDE wins if price < target)."
            ],
            "type": "u8"
          },
          {
            "name": "createdTs",
            "type": "i64"
          },
          {
            "name": "closeTs",
            "docs": [
              "Bets are accepted while now < close_ts."
            ],
            "type": "i64"
          },
          {
            "name": "expiryTs",
            "type": "i64"
          },
          {
            "name": "ridePool",
            "type": "u64"
          },
          {
            "name": "fadePool",
            "type": "u64"
          },
          {
            "name": "rideCount",
            "type": "u32"
          },
          {
            "name": "fadeCount",
            "type": "u32"
          },
          {
            "name": "status",
            "docs": [
              "0 = Open, 1 = Settled, 2 = Void."
            ],
            "type": "u8"
          },
          {
            "name": "outcome",
            "docs": [
              "0 = none, 1 = Ride, 2 = Fade."
            ],
            "type": "u8"
          },
          {
            "name": "settlePrice",
            "type": "i64"
          },
          {
            "name": "settleExpo",
            "type": "i32"
          },
          {
            "name": "settlePublishTime",
            "type": "i64"
          },
          {
            "name": "payoutPool",
            "docs": [
              "Amount shared by the winning side (total pot minus rake)."
            ],
            "type": "u64"
          },
          {
            "name": "protocolFee",
            "docs": [
              "Sent to the treasury ATA at settlement."
            ],
            "type": "u64"
          },
          {
            "name": "kolFee",
            "docs": [
              "Held in the vault until the KOL claims it."
            ],
            "type": "u64"
          },
          {
            "name": "kolFeeClaimed",
            "type": "bool"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "vaultBump",
            "type": "u8"
          },
          {
            "name": "protocolFeeBps",
            "docs": [
              "Copied from the config at create. Settle and void use these, never the",
              "live config, so update_config never changes an open battle's rules."
            ],
            "type": "u16"
          },
          {
            "name": "kolFeeBps",
            "type": "u16"
          },
          {
            "name": "settleWindowSecs",
            "type": "u32"
          },
          {
            "name": "voidGraceSecs",
            "type": "u32"
          },
          {
            "name": "uniquePrice",
            "type": "bool"
          },
          {
            "name": "slug",
            "type": "string"
          }
        ]
      }
    },
    {
      "name": "battleCreated",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "battle",
            "type": "pubkey"
          },
          {
            "name": "slug",
            "type": "string"
          },
          {
            "name": "creator",
            "type": "pubkey"
          },
          {
            "name": "feedId",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "targetPrice",
            "type": "i64"
          },
          {
            "name": "targetExpo",
            "type": "i32"
          },
          {
            "name": "direction",
            "type": "u8"
          },
          {
            "name": "closeTs",
            "type": "i64"
          },
          {
            "name": "expiryTs",
            "type": "i64"
          },
          {
            "name": "protocolFeeBps",
            "docs": [
              "Copied from the config; fixed for this battle."
            ],
            "type": "u16"
          },
          {
            "name": "kolFeeBps",
            "type": "u16"
          },
          {
            "name": "settleWindowSecs",
            "type": "u32"
          },
          {
            "name": "voidGraceSecs",
            "type": "u32"
          },
          {
            "name": "uniquePrice",
            "type": "bool"
          }
        ]
      }
    },
    {
      "name": "battleSettled",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "battle",
            "type": "pubkey"
          },
          {
            "name": "outcome",
            "type": "u8"
          },
          {
            "name": "settlePrice",
            "type": "i64"
          },
          {
            "name": "settleExpo",
            "type": "i32"
          },
          {
            "name": "settlePublishTime",
            "type": "i64"
          },
          {
            "name": "ridePool",
            "type": "u64"
          },
          {
            "name": "fadePool",
            "type": "u64"
          },
          {
            "name": "payoutPool",
            "type": "u64"
          },
          {
            "name": "protocolFee",
            "type": "u64"
          },
          {
            "name": "kolFee",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "battleVoided",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "battle",
            "type": "pubkey"
          },
          {
            "name": "reason",
            "docs": [
              "0 = one-sided pool, 1 = grace period expired, 2 = exact price tie."
            ],
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "betPlaced",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "battle",
            "type": "pubkey"
          },
          {
            "name": "user",
            "type": "pubkey"
          },
          {
            "name": "side",
            "type": "u8"
          },
          {
            "name": "amount",
            "type": "u64"
          },
          {
            "name": "ridePool",
            "type": "u64"
          },
          {
            "name": "fadePool",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "config",
      "docs": [
        "Global protocol settings. PDA `[\"config\"]`."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "admin",
            "type": "pubkey"
          },
          {
            "name": "treasury",
            "docs": [
              "Wallet whose USDC ATA receives protocol fees at settlement."
            ],
            "type": "pubkey"
          },
          {
            "name": "usdcMint",
            "type": "pubkey"
          },
          {
            "name": "protocolFeeBps",
            "docs": [
              "Fees, settle window, void grace and price rule (unique_price) are defaults",
              "for new battles. Each battle copies them at create, so update_config never",
              "changes the rules of an open battle."
            ],
            "type": "u16"
          },
          {
            "name": "kolFeeBps",
            "type": "u16"
          },
          {
            "name": "settleWindowSecs",
            "docs": [
              "Accepted Pyth publish_time range is [expiry_ts, expiry_ts + settle_window_secs]."
            ],
            "type": "u32"
          },
          {
            "name": "voidGraceSecs",
            "docs": [
              "Anyone may void an unsettled battle once now >= expiry_ts + void_grace_secs."
            ],
            "type": "u32"
          },
          {
            "name": "minBet",
            "type": "u64"
          },
          {
            "name": "paused",
            "type": "bool"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "uniquePrice",
            "docs": [
              "true: settle only with the first Pyth update at or after expiry",
              "(prev_publish_time < expiry_ts <= publish_time), as EVM `parsePriceFeedUpdatesUnique`.",
              "false: any update published in the window settles."
            ],
            "type": "bool"
          }
        ]
      }
    },
    {
      "name": "configUpdated",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "admin",
            "type": "pubkey"
          },
          {
            "name": "treasury",
            "type": "pubkey"
          },
          {
            "name": "protocolFeeBps",
            "type": "u16"
          },
          {
            "name": "kolFeeBps",
            "type": "u16"
          },
          {
            "name": "settleWindowSecs",
            "type": "u32"
          },
          {
            "name": "voidGraceSecs",
            "type": "u32"
          },
          {
            "name": "minBet",
            "type": "u64"
          },
          {
            "name": "paused",
            "type": "bool"
          },
          {
            "name": "uniquePrice",
            "type": "bool"
          }
        ]
      }
    },
    {
      "name": "kolFeesClaimed",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "battle",
            "type": "pubkey"
          },
          {
            "name": "kol",
            "type": "pubkey"
          },
          {
            "name": "amount",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "kolWalletSet",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "battle",
            "type": "pubkey"
          },
          {
            "name": "kolWallet",
            "type": "pubkey"
          }
        ]
      }
    },
    {
      "name": "payoutClaimed",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "battle",
            "type": "pubkey"
          },
          {
            "name": "user",
            "type": "pubkey"
          },
          {
            "name": "amount",
            "type": "u64"
          },
          {
            "name": "refund",
            "docs": [
              "true when the battle was void and this is a refund."
            ],
            "type": "bool"
          }
        ]
      }
    },
    {
      "name": "position",
      "docs": [
        "A user's stake in one battle. PDA `[\"position\", battle, user]`.",
        "A user may hold both sides."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "battle",
            "type": "pubkey"
          },
          {
            "name": "user",
            "type": "pubkey"
          },
          {
            "name": "rideAmount",
            "type": "u64"
          },
          {
            "name": "fadeAmount",
            "type": "u64"
          },
          {
            "name": "claimed",
            "type": "bool"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "priceFeedMessage",
      "repr": {
        "kind": "c"
      },
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "feedId",
            "docs": [
              "`FeedId` but avoid the type alias because of compatibility issues with Anchor's `idl-build` feature."
            ],
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "price",
            "type": "i64"
          },
          {
            "name": "conf",
            "type": "u64"
          },
          {
            "name": "exponent",
            "type": "i32"
          },
          {
            "name": "publishTime",
            "docs": [
              "The timestamp of this price update in seconds"
            ],
            "type": "i64"
          },
          {
            "name": "prevPublishTime",
            "docs": [
              "The timestamp of the previous price update. This field is intended to allow users to",
              "identify the single unique price update for any moment in time:",
              "for any time t, the unique update is the one such that prev_publish_time < t <= publish_time.",
              "",
              "Note that there may not be such an update while we are migrating to the new message-sending logic,",
              "as some price updates on pythnet may not be sent to other chains (because the message-sending",
              "logic may not have triggered). We can solve this problem by making the message-sending mandatory",
              "(which we can do once publishers have migrated over).",
              "",
              "Additionally, this field may be equal to publish_time if the message is sent on a slot where",
              "where the aggregation was unsuccesful. This problem will go away once all publishers have",
              "migrated over to a recent version of pyth-agent."
            ],
            "type": "i64"
          },
          {
            "name": "emaPrice",
            "type": "i64"
          },
          {
            "name": "emaConf",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "priceUpdateV2",
      "docs": [
        "A price update account. This account is used by the Pyth Receiver program to store a verified price update from a Pyth price feed.",
        "It contains:",
        "- `write_authority`: The write authority for this account. This authority can close this account to reclaim rent or update the account to contain a different price update.",
        "- `verification_level`: The [`VerificationLevel`] of this price update. This represents how many Wormhole guardian signatures have been verified for this price update.",
        "- `price_message`: The actual price update.",
        "- `posted_slot`: The slot at which this price update was posted."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "writeAuthority",
            "type": "pubkey"
          },
          {
            "name": "verificationLevel",
            "type": {
              "defined": {
                "name": "verificationLevel"
              }
            }
          },
          {
            "name": "priceMessage",
            "type": {
              "defined": {
                "name": "priceFeedMessage"
              }
            }
          },
          {
            "name": "postedSlot",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "updateConfigArgs",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "admin",
            "type": {
              "option": "pubkey"
            }
          },
          {
            "name": "treasury",
            "type": {
              "option": "pubkey"
            }
          },
          {
            "name": "protocolFeeBps",
            "type": {
              "option": "u16"
            }
          },
          {
            "name": "kolFeeBps",
            "type": {
              "option": "u16"
            }
          },
          {
            "name": "settleWindowSecs",
            "type": {
              "option": "u32"
            }
          },
          {
            "name": "voidGraceSecs",
            "type": {
              "option": "u32"
            }
          },
          {
            "name": "minBet",
            "type": {
              "option": "u64"
            }
          },
          {
            "name": "paused",
            "type": {
              "option": "bool"
            }
          },
          {
            "name": "uniquePrice",
            "type": {
              "option": "bool"
            }
          }
        ]
      }
    },
    {
      "name": "verificationLevel",
      "docs": [
        "Pyth price updates are bridged to all blockchains via Wormhole.",
        "Using the price updates on another chain requires verifying the signatures of the Wormhole guardians.",
        "The usual process is to check the signatures for two thirds of the total number of guardians, but this can be cumbersome on Solana because of the transaction size limits,",
        "so we also allow for partial verification.",
        "",
        "This enum represents how much a price update has been verified:",
        "- If `Full`, we have verified the signatures for two thirds of the current guardians.",
        "- If `Partial`, only `num_signatures` guardian signatures have been checked.",
        "",
        "# Warning",
        "Using partially verified price updates is dangerous, as it lowers the threshold of guardians that need to collude to produce a malicious price update."
      ],
      "type": {
        "kind": "enum",
        "variants": [
          {
            "name": "partial",
            "fields": [
              {
                "name": "numSignatures",
                "type": "u8"
              }
            ]
          },
          {
            "name": "full"
          }
        ]
      }
    }
  ],
  "constants": [
    {
      "name": "battleSeed",
      "type": "bytes",
      "value": "[98, 97, 116, 116, 108, 101]"
    },
    {
      "name": "configSeed",
      "type": "bytes",
      "value": "[99, 111, 110, 102, 105, 103]"
    },
    {
      "name": "maxTotalFeeBps",
      "docs": [
        "Protocol + KOL fee may never exceed 10% of the pot."
      ],
      "type": "u16",
      "value": "1000"
    },
    {
      "name": "positionSeed",
      "type": "bytes",
      "value": "[112, 111, 115, 105, 116, 105, 111, 110]"
    },
    {
      "name": "vaultSeed",
      "type": "bytes",
      "value": "[118, 97, 117, 108, 116]"
    }
  ]
};
