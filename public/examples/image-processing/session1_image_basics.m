%% Session 1: An Image Is a Matrix
% Objective: Help students understand that a digital image is essentially
% a matrix of numerical values.

clear; clc; close all;

%% 1) Reading and Displaying an Image
I = imread('cameraman.tif');
figure; imshow(I); title('Original');

%% 2) What Is an Image? Dimensions, Data Type, and Pixel Values
whos I                       % Display the dimensions and data type
disp(size(I));               % Display the number of rows and columns
disp(class(I));              % uint8 represents integer values from 0 to 255
fprintf('Minimum value: %d   Maximum value: %d\n', min(I(:)), max(I(:)));

% Display a small 6-by-6 block of pixel values from the image
disp(I(100:105, 100:105));

%% 3) Modifying Pixel Values
I2 = I;
I2(50:100, 50:100) = 255;    % Create a white square
figure; imshow(I2); title('White square');

I3 = I;
I3(50:100, 50:100) = 0;      % Create a black square
figure; imshow(I3); title('Black square');

%% 4) Cropping a Region of the Image
J = I(30:130, 90:190);
figure; imshow(J); title('Cropped');

%% 5) Brightening and Darkening: Applying Arithmetic Operations to an Image
brighter = I + 60;           % Pixel values cannot exceed 255
darker   = I - 60;           % Pixel values cannot go below 0
figure;
subplot(1,3,1); imshow(darker);  title('-60');
subplot(1,3,2); imshow(I);       title('Original');
subplot(1,3,3); imshow(brighter);title('+60');

%% 6) Color Images: Three Matrices Combined
C = imread('peppers.png');
disp(size(C));               % Rows x columns x 3 color channels
R = C(:,:,1); G = C(:,:,2); B = C(:,:,3);

figure;
subplot(2,2,1); imshow(C); title('RGB');
subplot(2,2,2); imshow(R); title('Red channel');
subplot(2,2,3); imshow(G); title('Green channel');
subplot(2,2,4); imshow(B); title('Blue channel');

Cgray = rgb2gray(C);
figure; imshow(Cgray); title('Grayscale image');

%% 7) Medical Imaging: 27 MRI Slices of the Head
load mri                     % Loads variable D containing 27 MRI slices
% dicomread
disp(size(D));               % 128 x 128 x 1 x 27

figure;
montage(D, 'Size', [3 9]);
% montage(D);
title('MRI slices');

S = D(:,:,1,13);             % Extract slice number 13
figure; imshow(S); title('MRI slice 13');

%% Home Work 10

% 1) Display MRI slices 5 and 25 side by side.
% 2) Add a white square to a region of slice 13.
% 3) Find the minimum and maximum pixel values in slice 13.