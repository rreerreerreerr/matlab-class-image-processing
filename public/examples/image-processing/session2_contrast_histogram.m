
%% Session 2: Brightness, Contrast, and Histogram
% Objective: Help students understand that a histogram counts pixels
% and learn how to improve an image with poor contrast.

clear; clc; close all;

%% 1) Low-Contrast Image and Its Histogram
I = imread('pout.tif');
figure;
subplot(1,2,1); imshow(I);  title('Low contrast');
subplot(1,2,2); imhist(I);  title('Histogram');
% Observation: Pixel intensity values are concentrated within a narrow range.

fprintf('Minimum: %d   Maximum: %d\n', min(I(:)), max(I(:)));

%% 2) Stretching the Histogram Across the Full Range (Contrast Stretching)
J1 = imadjust(I, stretchlim(I), [0 1]);
figure;
subplot(2,2,1); imshow(I);  title('Original');
subplot(2,2,2); imhist(I);
subplot(2,2,3); imshow(J1); title('Stretched');
subplot(2,2,4); imhist(J1);

%% 3) Histogram Equalization
J2 = histeq(I);
figure;
subplot(2,2,1); imshow(I);  title('Original');
subplot(2,2,2); imhist(I);
subplot(2,2,3); imshow(J2); title('Equalized');
subplot(2,2,4); imhist(J2);

%% 4) Local Enhancement: Processing Each Region Separately (CLAHE)
J3 = adapthisteq(I);
figure;
subplot(1,3,1); imshow(J1); title('Stretch');
subplot(1,3,2); imshow(J2); title('Histeq');
subplot(1,3,3); imshow(J3); title('CLAHE');

%% 5) Gamma Correction: Nonlinear Brightening and Darkening
Ia = imadjust(I, [], [], 0.5);   % Gamma below 1: brighter image
Ib = imadjust(I, [], [], 2);     % Gamma above 1: darker image
figure;
subplot(1,3,1); imshow(Ia); title('gamma = 0.5');
subplot(1,3,2); imshow(I);  title('Original');
subplot(1,3,3); imshow(Ib); title('gamma = 2');

%% 6) Applying the Same Concepts to a Medical Image
load mri
S = D(:,:,1,6);
Se = histeq(S);
Sc = adapthisteq(S);


figure;
subplot(2,3,1); imshow(S);  title('MRI');
subplot(2,3,2); imshow(Se); title('Histeq');
subplot(2,3,3); imshow(Sc); title('CLAHE');
subplot(2,3,4); imhist(S);
subplot(2,3,5); imhist(Se);
subplot(2,3,6); imhist(Sc);
