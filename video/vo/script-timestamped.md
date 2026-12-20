# Blanket Run — timestamped voiceover script

Total running time 03:00.16 · voice: Gemini TTS (voice "Sulafat"), tempo factor 1.0641


## Hook

| In | Out | Line |
|---|---|---|
| 00:01.00 | 00:05.30 | Delhi. A December night, a few degrees above freezing. |
| 00:05.70 | 00:13.18 | In a community hall, donated blankets sit in sealed bags. Across the river, a night shelter is running short. |
| 00:13.78 | 00:18.75 | What if the blankets people need are already here... and nobody knows where to take them? |

## Problem

| In | Out | Line |
|---|---|---|
| 00:22.05 | 00:30.07 | Most evenings, this runs on group chats. Two volunteers drive to the same bag. Someone says, I'll take it, and never shows. |
| 00:30.47 | 00:39.95 | A shelter fills up while a driver is still on the road, and another request goes unanswered. Not for lack of blankets, but for lack of coordination. |

## Solution

| In | Out | Line |
|---|---|---|
| 00:41.24 | 00:50.84 | Blanket Run is one live board that routes every donated bundle to the shelter that needs it most, and makes sure only one volunteer ever carries it. |

## Live demo

| In | Out | Line |
|---|---|---|
| 00:51.54 | 00:57.57 | A shelter coordinator signs in and posts tonight's need: forty blankets, critical. |
| 00:57.97 | 01:02.61 | At a donation desk, a coordinator logs a fresh bundle of blankets. |
| 01:03.02 | 01:10.58 | On the needs board, the most urgent requests rise to the top, each with matching stock, nearest first. |
| 01:10.98 | 01:20.05 | Priya claims thirty blankets. A claim is a ninety-minute lease. If she never shows, the bundle returns to the pool on its own. |
| 01:20.55 | 01:33.55 | Now the hard part. Priya and Rohan tap the same bundle at the same moment. Exactly one wins. Rohan isn't stuck: he's shown the next best bundles for that shelter. |
| 01:34.15 | 01:47.39 | Mid-delivery, Kashmere Gate fills up and lowers its request. Within seconds, the driver is warned, and offered the nearest shelters that still need blankets. One tap, and the delivery counts there. |
| 01:47.79 | 01:51.52 | Delivered. The board and the impact numbers update for everyone. |
| 01:51.97 | 02:01.18 | And it isn't luck. Twenty claims on one bundle, at the same instant: one accepted, nineteen rejected, zero double bookings. |

## Technical

| In | Out | Line |
|---|---|---|
| 02:01.98 | 02:15.17 | Under the hood, it's serverless on AWS. CloudFront and S3 serve the app, API Gateway and one Lambda function run the API, and Cognito protects the coordinator desks. |
| 02:15.62 | 02:28.01 | Every claim is a DynamoDB conditional write, committed in one transaction with the volunteer's claim slot. One winner, at most three runs each, and a retry never counts twice. |
| 02:28.46 | 02:37.50 | It ships from one SAM template through GitHub Actions. Live push, offline sync and route planning come next. They aren't built yet. |

## Impact and vision

| In | Out | Line |
|---|---|---|
| 02:38.40 | 02:43.05 | Blanket Run is a working prototype. It hasn't been used by a shelter yet. |
| 02:43.50 | 02:52.36 | The goal: no blanket left sitting in a hall, no wasted trip in the cold, and no shelter left wondering if help is coming. |

## Closing

| In | Out | Line |
|---|---|---|
| 02:53.46 | 02:56.96 | Blanket Run. Every blanket has a destination. |
